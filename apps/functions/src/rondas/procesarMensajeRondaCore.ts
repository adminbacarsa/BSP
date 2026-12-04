/**
 * Motor compartido Cloud inbox + bridge (grupo SP).
 * Devuelve reply; el caller envía por Cloud API o Baileys.
 */
import * as admin from 'firebase-admin';
import { decodificarImagen, leerQr } from '../marcosLote/leerQr';
import { normPhoneWa } from '../whatsapp/waCloudTypes';
import {
  aplicarQrSesion,
  aplicarTickGps,
  draftSesionInicio,
  DURACION_SESION_MS,
  textoIntencionIniciarRonda,
} from './rondaSesionMotor';
import {
  buscarSesionActivaPorEmpleado,
  buscarSesionActivaPorPhone,
  cargarRonda,
  cerrarSesionIncompleta,
  crearSesionDoc,
  listarRondasActivasObjetivo,
  persistirSesionYMarcas,
  registrarCierreIncompletaLibro,
} from './rondaSesionPersist';
import type { RondaSesion } from './rondasTypes';
import { descargarMediaWaCloud } from './waCloudMedia';
import { extraerPayloadQrRonda, parsePayloadQrPunto, puntosActivos } from './rondasLogic';
import {
  msgAyudaRonda,
  msgPuntoMarcadoGps,
  msgPuntoMarcadoQr,
  msgQrIllegibleFoto,
  msgRondaCancelada,
  msgRondaIniciada,
  msgSesionVencida,
  msgSinCircuito,
  msgSinSesion,
  msgSinTurno,
  msgYaActiva,
  textoCancelaRonda,
  textoPideAyudaRonda,
} from './waRondaMensajes';

const FieldValue = admin.firestore.FieldValue;

/** Phone o legajo del turno (sesión App sin phoneNorm). */
async function resolverSesionActivaWa(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  phone: string,
): Promise<(RondaSesion & { id: string }) | null> {
  const porPhone = await buscarSesionActivaPorPhone(db, empresaId, phone);
  if (porPhone) return porPhone;
  const turno = await buscarTurnoPorPhone(db, empresaId, phone);
  if (!turno?.employeeId) return null;
  return buscarSesionActivaPorEmpleado(db, empresaId, turno.employeeId, turno.objectiveId);
}

export type ProcesarMensajeRondaInput = {
  empresaId: string;
  phone: string;
  type: string;
  text?: string;
  location?: { lat?: number; lng?: number } | null;
  mediaId?: string;
  /** QR ya decodificado (bridge); si viene, no hace falta mediaId. */
  qrPayload?: string;
  nowMs?: number;
};

export type ProcesarMensajeRondaResult = {
  handled: boolean;
  reply: string | null;
  skip?: string;
  action?: string;
  sesionId?: string | null;
  meta?: Record<string, unknown>;
};

/** Igual que Ops/Modo Rápido: el teléfono vive en empleados, no en turnos. */
async function employeeIdsPorPhone(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  phone: string,
): Promise<Set<string>> {
  const ids = new Set<string>();
  const snap = await db
    .collection('empleados')
    .where('empresaId', '==', empresaId)
    .limit(800)
    .get();
  for (const d of snap.docs) {
    const data = d.data() || {};
    const p = normPhoneWa(data.telefono || data.phone || data.celular);
    if (p && p === phone) ids.add(d.id);
  }
  return ids;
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

  const empIds = await employeeIdsPorPhone(db, empresaId, phone);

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
    const employeeId = String(data.employeeId || data.empleadoId || '').trim();
    const pTurno = normPhoneWa(data.phone || data.telefono);
    const matchPhone = !!pTurno && pTurno === phone;
    const matchEmp = !!employeeId && empIds.has(employeeId);
    if (!matchPhone && !matchEmp) continue;
    const status = String(data.status || '').toUpperCase();
    if (status === 'CANCELLED' || status === 'INACTIVE') continue;
    // Solo turno fichado presente: sin presente no inicia ronda (igual que App).
    const presente = data.isPresent === true || status === 'PRESENT';
    if (!presente) continue;
    const start = toMs(data.startTime);
    const end = toMs(data.endTime ?? data.startTime);
    // Grace 3 h post-fin: Ops sigue mostrando presente un rato después del fin teórico.
    const enCurso =
      Number.isFinite(start)
      && Number.isFinite(end)
      && start <= now
      && now <= end + 3 * 60 * 60 * 1000;
    const row = {
      employeeId,
      empleadoNombre:
        String(data.employeeName || data.empleadoNombre || data.nombre || '').trim() || 'Guardia',
      objectiveId: String(data.objectiveId || '').trim(),
      objectiveName: String(data.objectiveName || data.objetivoNombre || '').trim(),
      clientId: String(data.clientId || '').trim(),
      clientName: String(data.clientName || '').trim(),
      shiftId: d.id,
      phone,
    };
    if (!row.employeeId || !row.objectiveId) continue;
    const score = enCurso ? 2 : 1;
    if (!best || score > best.score) best = { score, row };
  }
  return best?.row || null;
}

/** ¿Vale la pena mandar este mensaje al motor de ronda? (bridge). */
export function esCandidatoRondaWa(input: {
  type?: string;
  text?: string;
  hasLocation?: boolean;
}): boolean {
  const type = String(input.type || '').toLowerCase();
  const text = String(input.text || '').trim();
  if (textoPideAyudaRonda(text) || textoIntencionIniciarRonda(text)) return true;
  if (text && (parsePayloadQrPunto(text) || extraerPayloadQrRonda(text))) return true;
  if (text && textoCancelaRonda(text)) return true;
  if (type === 'location' || input.hasLocation) return true;
  if (type === 'image') return true;
  return false;
}

export async function procesarMensajeRondaCore(
  db: FirebaseFirestore.Firestore,
  input: ProcesarMensajeRondaInput,
): Promise<ProcesarMensajeRondaResult> {
  const empresaId = String(input.empresaId || '').trim();
  const phone = normPhoneWa(input.phone);
  const type = String(input.type || '').toLowerCase();
  const text = String(input.text || '').trim();
  const location = input.location || null;
  const mediaId = String(input.mediaId || '').trim();
  const nowMs = Number(input.nowMs) > 0 ? Number(input.nowMs) : Date.now();

  if (!empresaId || !phone) {
    return { handled: false, reply: null, skip: 'sin_phone' };
  }

  if (type === 'text' && textoPideAyudaRonda(text)) {
    return { handled: true, reply: msgAyudaRonda(), action: 'ayuda' };
  }

  if (type === 'text' && textoCancelaRonda(text)) {
    const activa = await resolverSesionActivaWa(db, empresaId, phone);
    if (!activa?.id) {
      return {
        handled: true,
        reply: msgSinSesion(),
        skip: 'cancel_sin_sesion',
      };
    }
    const rondaCancel = await cargarRonda(db, activa.rondaId);
    await cerrarSesionIncompleta(db, activa.id, {
      reason: 'MANUAL',
      nowMs: Date.now(),
      puntosTotal: rondaCancel ? puntosActivos(rondaCancel).length : null,
    });
    return {
      handled: true,
      reply: msgRondaCancelada(activa.rondaNombre),
      action: 'cancel',
      sesionId: activa.id,
    };
  }

  if (type === 'text' && textoIntencionIniciarRonda(text)) {
    const activa = await resolverSesionActivaWa(db, empresaId, phone);
    if (activa) {
      // Asegura phoneNorm (sesión iniciada en App) y alarga si queda poco tiempo.
      const patch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
      if (!activa.phoneNorm) patch.phoneNorm = phone;
      const restante = Number(activa.expiresAtMs) - Date.now();
      let expiresAtMs = Number(activa.expiresAtMs) || 0;
      if (restante < 10 * 60_000) {
        expiresAtMs = Date.now() + DURACION_SESION_MS;
        patch.expiresAtMs = expiresAtMs;
      }
      if (Object.keys(patch).length > 1) {
        await db.collection('ronda_sesiones').doc(activa.id!).update(patch);
      }
      const faltanMin = Math.max(0, expiresAtMs - Date.now()) / 60_000;
      return {
        handled: true,
        reply: msgYaActiva(activa.rondaNombre, faltanMin),
        skip: 'ya_activa',
        sesionId: activa.id,
      };
    }

    const turno = await buscarTurnoPorPhone(db, empresaId, phone);
    if (!turno) {
      return { handled: true, reply: msgSinTurno(), skip: 'sin_turno' };
    }

    const circuitos = await listarRondasActivasObjetivo(db, empresaId, turno.objectiveId);
    const ronda = circuitos[0] || null;
    if (!ronda) {
      return {
        handled: true,
        reply: msgSinCircuito(turno.objectiveName || undefined),
        skip: 'sin_ronda',
      };
    }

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
    return {
      handled: true,
      reply: msgRondaIniciada({
        rondaNombre: ronda.nombre,
        objectiveName: turno.objectiveName || ronda.objectiveName,
        otrasRondas: circuitos.map((c) => c.nombre),
        minutos: DURACION_SESION_MS / 60_000,
      }),
      action: 'start',
      sesionId,
    };
  }

  const sesion = await resolverSesionActivaWa(db, empresaId, phone);
  if (!sesion) {
    const pideRonda =
      type === 'image'
      || (text && parsePayloadQrPunto(text))
      || Boolean(String(input.qrPayload || '').trim() && parsePayloadQrPunto(String(input.qrPayload)));
    // Ubicación sin sesión = silencio (el grupo SP también usa live loc para fichada).
    if (type === 'location') {
      return { handled: false, reply: null, skip: 'sin_sesion_silent' };
    }
    if (pideRonda) {
      return { handled: true, reply: msgSinSesion(), skip: 'sin_sesion' };
    }
    return { handled: false, reply: null, skip: 'no_aplica' };
  }

  if (sesion.id && !sesion.phoneNorm) {
    sesion.phoneNorm = phone;
    await db.collection('ronda_sesiones').doc(sesion.id).update({
      phoneNorm: phone,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  const ronda = await cargarRonda(db, sesion.rondaId);
  if (!ronda) {
    return { handled: false, reply: null, skip: 'ronda_missing', sesionId: sesion.id };
  }

  if (type === 'location' && location) {
    const lat = Number(location.lat);
    const lng = Number(location.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { handled: false, reply: null, skip: 'loc_invalida', sesionId: sesion.id };
    }
    const result = aplicarTickGps({
      sesion,
      ronda,
      coords: { lat, lng },
      nowMs,
      canal: 'WA',
    });
    await persistirSesionYMarcas(db, sesion.id!, result.sesion, result.nuevasMarcas);
    if (result.vencida && result.sesion.estado === 'INCOMPLETA') {
      await registrarCierreIncompletaLibro(db, sesion.id!, result.sesion, {
        reason: 'TIMEOUT',
        nowMs,
        puntosTotal: puntosActivos(ronda).length,
      });
    }
    if (result.nuevasMarcas.length) {
      const names = result.nuevasMarcas.map((m) => m.puntoNombre).join(', ');
      return {
        handled: true,
        reply: msgPuntoMarcadoGps({
          nombres: names,
          hechos: result.sesion.puntosHechos?.length || 0,
          total: puntosActivos(ronda).length,
          completa: result.sesion.estado === 'COMPLETA',
        }),
        action: 'gps_tick',
        sesionId: sesion.id,
        meta: { marcas: result.nuevasMarcas.length },
      };
    }
    if (result.vencida) {
      return {
        handled: true,
        reply: msgSesionVencida(),
        action: 'gps_tick',
        sesionId: sesion.id,
      };
    }
    // Tick sin marca nueva: no spamear.
    return {
      handled: true,
      reply: null,
      action: 'gps_tick',
      sesionId: sesion.id,
      meta: { marcas: 0 },
    };
  }

  let qrPayload =
    extraerPayloadQrRonda(String(input.qrPayload || ''))
    || String(input.qrPayload || '').trim();
  let qrFuente: 'texto' | 'imagen' | 'bridge' | '' = qrPayload ? 'bridge' : '';
  if (!qrPayload && text) {
    const fromText = extraerPayloadQrRonda(text);
    if (fromText) {
      qrPayload = fromText;
      qrFuente = 'texto';
    }
  } else if (!qrPayload && type === 'image' && mediaId) {
    const media = await descargarMediaWaCloud(db, { empresaId, mediaId });
    if (media?.buffer) {
      const rgba = decodificarImagen(media.buffer);
      if (rgba) {
        const decoded = leerQr(rgba);
        if (decoded) {
          qrPayload = extraerPayloadQrRonda(decoded) || decoded.trim();
          qrFuente = 'imagen';
        }
      }
    }
  }

  if (!qrPayload) {
    if (type === 'image') {
      return {
        handled: true,
        reply: msgQrIllegibleFoto(),
        skip: 'qr_illegible',
        sesionId: sesion.id,
      };
    }
    return { handled: false, reply: null, skip: 'no_qr', sesionId: sesion.id };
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
  if (result.vencida && result.sesion.estado === 'INCOMPLETA') {
    await registrarCierreIncompletaLibro(db, sesion.id!, result.sesion, {
      reason: 'TIMEOUT',
      nowMs,
      puntosTotal: puntosActivos(ronda).length,
    });
  }

  return {
    handled: true,
    reply: msgPuntoMarcadoQr({
      ok: result.ok,
      puntoNombre: result.marca?.puntoNombre || '',
      completa: result.sesion.estado === 'COMPLETA',
      mensajeError: result.mensaje,
    }),
    action: 'qr',
    sesionId: sesion.id,
    meta: { rondaOk: result.ok, rondaQrFuente: qrFuente || null },
  };
}
