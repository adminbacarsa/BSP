/**
 * Procesa mensajes WA Cloud (location / image / texto "ronda") contra sesiones activas.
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
  persistirSesionYMarcas,
  rondaDefaultDelObjetivo,
} from './rondaSesionPersist';
import { descargarMediaWaCloud } from './waCloudMedia';
import { parsePayloadQrPunto } from './rondasLogic';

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
    if (typeof v === 'object' && v !== null && typeof (v as { toMillis?: () => number }).toMillis === 'function') {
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
    const enCurso = Number.isFinite(start) && Number.isFinite(end) && start <= now && now <= end + 60 * 60 * 1000;
    const row = {
      employeeId: String(data.employeeId || data.empleadoId || '').trim(),
      empleadoNombre: String(data.employeeName || data.empleadoNombre || data.nombre || '').trim() || 'Guardia',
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

    // 1) Intención de iniciar por texto
    if (type === 'text' && textoIntencionIniciarRonda(text)) {
      const activa = await buscarSesionActivaPorPhone(db, empresaId, phone);
      if (activa) {
        const faltan = Math.max(0, Number(activa.expiresAtMs) - Date.now());
        await responderWa(
          db,
          empresaId,
          phone,
          `Ya tenés una ronda activa (${activa.rondaNombre}). Quedan ~${Math.round(faltan / 60000)} min. Compartí ubicación en vivo o mandá foto del QR.`,
        );
        await marcarProcesado(snap.ref, { rondaSkip: 'ya_activa', rondaSesionId: activa.id });
        return null;
      }

      const turno = await buscarTurnoPorPhone(db, empresaId, phone);
      if (!turno) {
        await responderWa(
          db,
          empresaId,
          phone,
          'No encontré tu turno con este teléfono. Iniciá el track desde el Libro de Guardia o la App.',
        );
        await marcarProcesado(snap.ref, { rondaSkip: 'sin_turno' });
        return null;
      }

      const ronda = await rondaDefaultDelObjetivo(db, empresaId, turno.objectiveId);
      if (!ronda) {
        await responderWa(db, empresaId, phone, 'Tu objetivo no tiene circuito de ronda configurado.');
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
        `Ronda «${ronda.nombre}» iniciada por 30 min. Compartí tu ubicación en vivo (WhatsApp → Ubicación → En tiempo real) o mandá foto del QR de cada punto.`,
      );
      await marcarProcesado(snap.ref, { rondaSesionId: sesionId, rondaAction: 'start' });
      return null;
    }

    // 2) Location / image → sesión activa
    const sesion = await buscarSesionActivaPorPhone(db, empresaId, phone);
    if (!sesion) {
      // Si mandan location/QR sin sesión, avisar una sola vez
      if (type === 'location' || type === 'image' || (text && parsePayloadQrPunto(text))) {
        await responderWa(
          db,
          empresaId,
          phone,
          'No hay ronda activa. Escribí «ronda» para iniciar (o usá Libro/App).',
        );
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
        const activosN = (ronda.puntos || []).filter((p) => p.activo !== false).length;
        const hechosN = result.sesion.puntosHechos?.length || 0;
        await responderWa(
          db,
          empresaId,
          phone,
          result.sesion.estado === 'COMPLETA'
            ? `Circuito completo. Ultimo punto: ${names}.`
            : `Punto marcado: ${names}. Hechos ${hechosN}/${activosN}.`,
        );
      } else if (result.vencida) {
        await responderWa(db, empresaId, phone, 'La sesión de ronda venció. Escribí «ronda» para otra.');
      }
      await marcarProcesado(snap.ref, {
        rondaSesionId: sesion.id,
        rondaAction: 'gps_tick',
        rondaMarcas: result.nuevasMarcas.length,
      });
      return null;
    }

    // QR por texto o imagen
    let qrPayload = '';
    if (text && parsePayloadQrPunto(text)) {
      qrPayload = text.trim();
    } else if (type === 'image' && mediaId) {
      const media = await descargarMediaWaCloud(db, { empresaId, mediaId });
      if (media?.buffer) {
        const rgba = decodificarImagen(media.buffer);
        if (rgba) {
          const decoded = leerQr(rgba);
          if (decoded) qrPayload = decoded.trim();
        }
      }
    } else if (type === 'image' && text && parsePayloadQrPunto(text)) {
      qrPayload = text.trim();
    }

    if (!qrPayload) {
      if (type === 'image') {
        await responderWa(
          db,
          empresaId,
          phone,
          'No pude leer un QR de ronda en la foto. Acercá el código y reenviá, o pegá el texto COSP-RONDA|…',
        );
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

    if (result.ok && result.marca) {
      await responderWa(
        db,
        empresaId,
        phone,
        result.sesion.estado === 'COMPLETA'
          ? `Circuito completo. Punto: ${result.marca.puntoNombre}.`
          : `QR ok · ${result.marca.puntoNombre}.`,
      );
    } else {
      await responderWa(
        db,
        empresaId,
        phone,
        result.mensaje || 'No se pudo validar el QR para esta ronda.',
      );
    }
    await marcarProcesado(snap.ref, {
      rondaSesionId: sesion.id,
      rondaAction: 'qr',
      rondaOk: result.ok,
    });
    return null;
  });
