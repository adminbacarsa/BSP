/**
 * Procesa mensajes WA Cloud (location / image / texto "ronda") contra sesiones activas.
 * Preferir texto del QR (COSP-RONDA|…) sobre foto.
 */
import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import { FieldValue } from 'firebase-admin/firestore';
import { decodificarImagen, leerQr } from '../marcosLote/leerQr';
import { enviarTextoWaCloud } from '../whatsapp/waCloudGraph';
import { WA_CLOUD_INBOX } from '../whatsapp/waCloudInbox';
import { normPhoneWa } from '../whatsapp/waCloudTypes';
import {
  aplicarQrSesion,
  aplicarTickGps,
  draftSesionInicio,
  DURACION_SESION_MS,
  textoIntencionIniciarRonda,
} from './rondaSesionMotor';
import {
  buscarSesionActivaPorPhone,
  cargarRonda,
  crearSesionDoc,
  listarRondasActivasObjetivo,
  persistirSesionYMarcas,
} from './rondaSesionPersist';
import { descargarMediaWaCloud } from './waCloudMedia';
import { parsePayloadQrPunto, puntosActivos } from './rondasLogic';
import {
  msgAyudaRonda,
  msgPuntoMarcadoGps,
  msgPuntoMarcadoQr,
  msgQrIllegibleFoto,
  msgRondaIniciada,
  msgSesionVencida,
  msgSinCircuito,
  msgSinSesion,
  msgSinTurno,
  msgYaActiva,
  textoPideAyudaRonda,
} from './waRondaMensajes';

async function responderWa(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  phone: string,
  text: string,
): Promise<void> {
  try {
    await enviarTextoWaCloud(db, { empresaId, toPhone: phone, text });
  } catch (e) {
    console.warn('[onWaCloudInboxRonda] reply fail', e instanceof Error ? e.message : e);
  }
}

async function marcarProcesado(
  ref: FirebaseFirestore.DocumentReference,
  patch: Record<string, unknown>,
): Promise<void> {
  await ref.set(
    {
      rondaProcessedAt: FieldValue.serverTimestamp(),
      ...patch,
    },
    { merge: true },
  );
}

async function buscarTurnoPorPhone(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  phoneNorm: string,
): Promise<{
  employeeId: string;
  empleadoNombre: string;
  objectiveId: string;
  objectiveName: string;
  clientId: string;
  clientName: string;
  shiftId: string;
  phone: string;
} | null> {
  const phone = normPhoneWa(phoneNorm);
  if (!phone) return null;
  const now = Date.now();
  const windowStart = admin.firestore.Timestamp.fromMillis(now - 16 * 60 * 60 * 1000);
  const windowEnd = admin.firestore.Timestamp.fromMillis(now + 8 * 60 * 60 * 1000);

  // Turnos recientes del tenant; match phone en memoria (índice phone no siempre existe).
  const snap = await db
    .collection('turnos')
    .where('empresaId', '==', empresaId)
    .where('startTime', '>=', windowStart)
    .where('startTime', '<=', windowEnd)
    .limit(400)
    .get();

  const toMs = (v: unknown): number => {
    if (v == null) return NaN;
    if (
      typeof v === 'object'
      && v !== null
      && typeof (v as { toMillis?: () => number }).toMillis === 'function'
    ) {
      return (v as { toMillis: () => number }).toMillis();
    }
    const n = new Date(String(v)).getTime();
    return Number.isFinite(n) ? n : NaN;
  };

  type Cand = {
    score: number;
    row: {
      employeeId: string;
      empleadoNombre: string;
      objectiveId: string;
      objectiveName: string;
      clientId: string;
      clientName: string;
      shiftId: string;
      phone: string;
    };
  };
  let best: Cand | null = null;
  for (const d of snap.docs) {
    const data = d.data();
    const p = normPhoneWa(data.phone || data.telefono);
    if (!p || p !== phone) continue;
    const status = String(data.status || '').toUpperCase();
    if (status === 'CANCELLED' || status === 'INACTIVE') continue;
    const start = toMs(data.startTime);
    const end = toMs(data.endTime ?? data.startTime);
    const enCurso =
      Number.isFinite(start)
      && Number.isFinite(end)
      && start <= now
      && now <= end + 60 * 60 * 1000;
    const row = {
      employeeId: String(data.employeeId || data.empleadoId || '').trim(),
      empleadoNombre:
        String(data.employeeName || data.empleadoNombre || data.nombre || '').trim() || 'Guardia',
      objectiveId: String(data.objectiveId || '').trim(),
      objectiveName: String(data.objectiveName || data.objetivoNombre || '').trim(),
      clientId: String(data.clientId || '').trim(),
      clientName: String(data.clientName || '').trim(),
      shiftId: d.id,
      phone: p,
    };
    if (!row.employeeId || !row.objectiveId) continue;
    const score = enCurso ? 2 : 1;
    if (!best || score > best.score) best = { score, row };
  }
  return best?.row || null;
}

export const onWaCloudInboxRonda = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 120, memory: '512MB' })
  .firestore.document(`${WA_CLOUD_INBOX}/{empresaId}/messages/{messageId}`)
  .onCreate(async (snap, context) => {
    const empresaId = String(context.params.empresaId || '').trim();
    const data = snap.data() || {};
    if (data.rondaProcessedAt) return null;

    const phone = normPhoneWa(data.phone);
    const type = String(data.type || '').toLowerCase();
    const text = String(data.text || '').trim();
    const location = data.location as { lat?: number; lng?: number } | null;
    const mediaId = String(data.mediaId || '').trim();
    const db = admin.firestore();

    if (!empresaId || !phone) {
      await marcarProcesado(snap.ref, { rondaSkip: 'sin_phone' });
      return null;
    }

    // 0) Ayuda
    if (type === 'text' && textoPideAyudaRonda(text)) {
      await responderWa(db, empresaId, phone, msgAyudaRonda());
      await marcarProcesado(snap.ref, { rondaAction: 'ayuda' });
      return null;
    }

    // 1) Intención de iniciar por texto
    if (type === 'text' && textoIntencionIniciarRonda(text)) {
      const activa = await buscarSesionActivaPorPhone(db, empresaId, phone);
      if (activa) {
        const faltanMin = Math.max(0, Number(activa.expiresAtMs) - Date.now()) / 60_000;
        await responderWa(
          db,
          empresaId,
          phone,
          msgYaActiva(activa.rondaNombre, faltanMin),
        );
        await marcarProcesado(snap.ref, { rondaSkip: 'ya_activa', rondaSesionId: activa.id });
        return null;
      }

      const turno = await buscarTurnoPorPhone(db, empresaId, phone);
      if (!turno) {
        await responderWa(db, empresaId, phone, msgSinTurno());
        await marcarProcesado(snap.ref, { rondaSkip: 'sin_turno' });
        return null;
      }

      const circuitos = await listarRondasActivasObjetivo(db, empresaId, turno.objectiveId);
      const ronda = circuitos[0] || null;
      if (!ronda) {
        await responderWa(
          db,
          empresaId,
          phone,
          msgSinCircuito(turno.objectiveName || undefined),
        );
        await marcarProcesado(snap.ref, { rondaSkip: 'sin_ronda' });
        return null;
      }

      const nowMs = Date.now();
      const draft = draftSesionInicio({
        empresaId,
        clientId: turno.clientId || ronda.clientId,
        clientName: turno.clientName || ronda.clientName,
        objectiveId: turno.objectiveId,
        objectiveName: turno.objectiveName || ronda.objectiveName,
        rondaId: ronda.id,
        rondaNombre: ronda.nombre,
        employeeId: turno.employeeId,
        empleadoNombre: turno.empleadoNombre,
        shiftId: turno.shiftId,
        phoneNorm: phone,
        canalInicio: 'WA',
        nowMs,
        duracionMs: DURACION_SESION_MS,
      });
      const sesionId = await crearSesionDoc(db, draft);
      await responderWa(
        db,
        empresaId,
        phone,
        msgRondaIniciada({
          rondaNombre: ronda.nombre,
          objectiveName: turno.objectiveName || ronda.objectiveName,
          otrasRondas: circuitos.map((c) => c.nombre),
          minutos: DURACION_SESION_MS / 60_000,
        }),
      );
      await marcarProcesado(snap.ref, { rondaSesionId: sesionId, rondaAction: 'start' });
      return null;
    }

    // 2) Location / image / QR texto → sesión activa
    const sesion = await buscarSesionActivaPorPhone(db, empresaId, phone);
    if (!sesion) {
      if (type === 'location' || type === 'image' || (text && parsePayloadQrPunto(text))) {
        await responderWa(db, empresaId, phone, msgSinSesion());
        await marcarProcesado(snap.ref, { rondaSkip: 'sin_sesion' });
      } else {
        await marcarProcesado(snap.ref, { rondaSkip: 'no_aplica' });
      }
      return null;
    }

    const ronda = await cargarRonda(db, sesion.rondaId);
    if (!ronda) {
      await marcarProcesado(snap.ref, { rondaSkip: 'ronda_missing', rondaSesionId: sesion.id });
      return null;
    }

    const nowMs = Number(data.ts) > 0 ? Number(data.ts) : Date.now();

    if (type === 'location' && location) {
      const lat = Number(location.lat);
      const lng = Number(location.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        await marcarProcesado(snap.ref, { rondaSkip: 'loc_invalida', rondaSesionId: sesion.id });
        return null;
      }
      const result = aplicarTickGps({
        sesion,
        ronda,
        coords: { lat, lng },
        nowMs,
        canal: 'WA',
      });
      await persistirSesionYMarcas(db, sesion.id!, result.sesion, result.nuevasMarcas);
      if (result.nuevasMarcas.length) {
        const names = result.nuevasMarcas.map((m) => m.puntoNombre).join(', ');
        const activosN = puntosActivos(ronda).length;
        const hechosN = result.sesion.puntosHechos?.length || 0;
        await responderWa(
          db,
          empresaId,
          phone,
          msgPuntoMarcadoGps({
            nombres: names,
            hechos: hechosN,
            total: activosN,
            completa: result.sesion.estado === 'COMPLETA',
          }),
        );
      } else if (result.vencida) {
        await responderWa(db, empresaId, phone, msgSesionVencida());
      }
      await marcarProcesado(snap.ref, {
        rondaSesionId: sesion.id,
        rondaAction: 'gps_tick',
        rondaMarcas: result.nuevasMarcas.length,
      });
      return null;
    }

    // QR: priorizar texto del mensaje; foto solo si no hay payload parseable.
    let qrPayload = '';
    let qrFuente: 'texto' | 'imagen' | '' = '';
    if (text && parsePayloadQrPunto(text)) {
      qrPayload = text.trim();
      qrFuente = 'texto';
    } else if (type === 'image' && mediaId) {
      const media = await descargarMediaWaCloud(db, { empresaId, mediaId });
      if (media?.buffer) {
        const rgba = decodificarImagen(media.buffer);
        if (rgba) {
          const decoded = leerQr(rgba);
          if (decoded) {
            qrPayload = decoded.trim();
            qrFuente = 'imagen';
          }
        }
      }
    }

    if (!qrPayload) {
      if (type === 'image') {
        await responderWa(db, empresaId, phone, msgQrIllegibleFoto());
        await marcarProcesado(snap.ref, { rondaSkip: 'qr_illegible', rondaSesionId: sesion.id });
      } else {
        await marcarProcesado(snap.ref, { rondaSkip: 'no_qr', rondaSesionId: sesion.id });
      }
      return null;
    }

    const coords =
      sesion.lastLat != null && sesion.lastLng != null
        ? { lat: Number(sesion.lastLat), lng: Number(sesion.lastLng) }
        : null;
    const result = aplicarQrSesion({
      sesion,
      ronda,
      qrPayload,
      coords,
      nowMs,
      canal: 'WA',
    });
    const nuevas = result.marca ? [result.marca] : [];
    await persistirSesionYMarcas(db, sesion.id!, result.sesion, nuevas);

    await responderWa(
      db,
      empresaId,
      phone,
      msgPuntoMarcadoQr({
        ok: result.ok,
        puntoNombre: result.marca?.puntoNombre || '',
        completa: result.sesion.estado === 'COMPLETA',
        mensajeError: result.mensaje,
      }),
    );
    await marcarProcesado(snap.ref, {
      rondaSesionId: sesion.id,
      rondaAction: 'qr',
      rondaOk: result.ok,
      rondaQrFuente: qrFuente || null,
    });
    return null;
  });
