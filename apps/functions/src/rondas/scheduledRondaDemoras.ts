/**
 * Cada 5 min: detecta demoras de tramo/vuelta y abre novedad RONDA_VENCIDA (dedup 45 min).
 */
import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import { FieldValue } from 'firebase-admin/firestore';
import { evaluarDemoraRonda } from './rondasLogic';
import type { MarcaRondaLite, ObjetivoRonda } from './rondasTypes';
import {
  cargarRonda,
  cerrarSesionIncompleta,
  cleanPuntosRonda,
  OBJETIVO_RONDAS,
  RONDA_SESIONES,
} from './rondaSesionPersist';
import { puntosActivos } from './rondasLogic';

const DEDUP_MS = 45 * 60 * 1000;

async function yaHayAlertaReciente(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  rondaId: string,
  tipo: string,
): Promise<boolean> {
  void empresaId;
  const desde = admin.firestore.Timestamp.fromMillis(Date.now() - DEDUP_MS);
  const snap = await db
    .collection('novedades')
    .where('type', '==', 'RONDA_VENCIDA')
    .where('rondaId', '==', rondaId)
    .where('createdAt', '>=', desde)
    .limit(15)
    .get();
  return snap.docs.some((d) => String(d.data()?.demoraTipo || '') === tipo);
}

async function marcasRecientes(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  objectiveId: string,
  rondaId: string,
  desdeMs: number,
): Promise<MarcaRondaLite[]> {
  const desde = admin.firestore.Timestamp.fromMillis(desdeMs);
  const snap = await db
    .collection('libro_guardia')
    .where('empresaId', '==', empresaId)
    .where('type', '==', 'ronda')
    .where('createdAt', '>=', desde)
    .limit(200)
    .get();
  const out: MarcaRondaLite[] = [];
  for (const d of snap.docs) {
    const data = d.data();
    if (String(data.objectiveId || '') !== objectiveId) continue;
    if (data.rondaId && String(data.rondaId) !== rondaId) continue;
    const createdAt = data.createdAt as { toMillis?: () => number } | undefined;
    const ms = createdAt?.toMillis?.() ?? (Number(data.createdAtMs) || 0);
    out.push({
      objectiveId,
      rondaId: data.rondaId ? String(data.rondaId) : rondaId,
      puntoRondaId: data.puntoRondaId ? String(data.puntoRondaId) : undefined,
      createdAtMs: ms,
      validacion: data.validacion ? String(data.validacion) : undefined,
    });
  }
  return out;
}

async function cerrarSesionesActivasVencidas(
  db: FirebaseFirestore.Firestore,
  nowMs: number,
): Promise<number> {
  const snap = await db
    .collection(RONDA_SESIONES)
    .where('estado', '==', 'ACTIVA')
    .limit(300)
    .get();
  let cerradas = 0;
  for (const doc of snap.docs) {
    const data = doc.data() || {};
    const expiresAtMs = Number(data.expiresAtMs) || 0;
    if (!expiresAtMs || expiresAtMs > nowMs) continue;
    let puntosTotal: number | null = null;
    const rondaId = String(data.rondaId || '').trim();
    if (rondaId) {
      const ronda = await cargarRonda(db, rondaId);
      if (ronda) puntosTotal = puntosActivos(ronda).length;
    }
    const res = await cerrarSesionIncompleta(db, doc.id, {
      reason: 'TIMEOUT',
      nowMs,
      puntosTotal,
    });
    if (res.estado === 'INCOMPLETA') cerradas += 1;
  }
  return cerradas;
}

export async function runRondaDemorasOnce(
  db: FirebaseFirestore.Firestore,
): Promise<{ revisadas: number; alertas: number; sesionesCerradas: number }> {
  const nowMs = Date.now();
  const sesionesCerradas = await cerrarSesionesActivasVencidas(db, nowMs);
  const rondasSnap = await db
    .collection(OBJETIVO_RONDAS)
    .where('activo', '==', true)
    .limit(400)
    .get();

  let revisadas = 0;
  let alertas = 0;

  for (const doc of rondasSnap.docs) {
    const data = doc.data();
    const empresaId = String(data.empresaId || '').trim();
    const objectiveId = String(data.objectiveId || '').trim();
    if (!empresaId || !objectiveId) continue;

    const ronda: ObjetivoRonda = {
      id: doc.id,
      empresaId,
      clientId: String(data.clientId || '').trim(),
      clientName: String(data.clientName || '').trim(),
      objectiveId,
      objectiveName: String(data.objectiveName || '').trim(),
      nombre: String(data.nombre || 'Ronda').trim(),
      activo: true,
      frecuenciaMinutos:
        data.frecuenciaMinutos == null || Number(data.frecuenciaMinutos) <= 0
          ? null
          : Number(data.frecuenciaMinutos),
      horaInicio: data.horaInicio ? String(data.horaInicio) : null,
      diasSemana: Array.isArray(data.diasSemana) ? data.diasSemana : [],
      medioDesplazamiento: (['PIE', 'MOTO', 'AUTO'].includes(String(data.medioDesplazamiento || '').toUpperCase())
        ? String(data.medioDesplazamiento).toUpperCase()
        : 'PIE') as ObjetivoRonda['medioDesplazamiento'],
      margenAlertaMinutos:
        data.margenAlertaMinutos == null ? null : Number(data.margenAlertaMinutos),
      duracionEstimadaMinutos:
        data.duracionEstimadaMinutos == null ? null : Number(data.duracionEstimadaMinutos),
      puntos: cleanPuntosRonda(data.puntos),
    };

    revisadas += 1;
    const lookbackMs = Math.max(
      (ronda.frecuenciaMinutos || 180) * 60_000,
      3 * 60 * 60 * 1000,
    );
    const marcas = await marcasRecientes(db, empresaId, objectiveId, doc.id, nowMs - lookbackMs);
    const demora = evaluarDemoraRonda({ ronda, marcas, nowMs });
    if (!demora) continue;

    if (await yaHayAlertaReciente(db, empresaId, doc.id, demora.tipo)) continue;

    await db.collection('novedades').add({
      type: 'RONDA_VENCIDA',
      status: 'PENDIENTE',
      source: 'RONDA_DEMORA_CRON',
      empresaId,
      objectiveId,
      objectiveName: ronda.objectiveName,
      clientId: ronda.clientId,
      clientName: ronda.clientName,
      title: `Ronda demorada · ${ronda.nombre}`,
      description: demora.mensaje,
      rondaId: doc.id,
      rondaNombre: ronda.nombre,
      demoraTipo: demora.tipo,
      demoraMin: demora.demoraMin,
      umbralMin: demora.umbralMin,
      ...(demora.puntoDesdeId ? { puntoDesdeId: demora.puntoDesdeId } : {}),
      ...(demora.puntoHastaId ? { puntoRondaId: demora.puntoHastaId } : {}),
      ...(demora.puntoHastaNombre ? { puntoRondaNombre: demora.puntoHastaNombre } : {}),
      createdAt: FieldValue.serverTimestamp(),
    });
    alertas += 1;
  }

  return { revisadas, alertas, sesionesCerradas };
}

export const scheduledRondaDemoras = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 120, memory: '512MB' })
  .pubsub.schedule('every 5 minutes')
  .timeZone('America/Argentina/Buenos_Aires')
  .onRun(async () => {
    const db = admin.firestore();
    const res = await runRondaDemorasOnce(db);
    if (res.alertas > 0 || res.sesionesCerradas > 0) {
      console.log(
        `[scheduledRondaDemoras] revisadas=${res.revisadas} alertas=${res.alertas} sesionesCerradas=${res.sesionesCerradas}`,
      );
    }
    return null;
  });
