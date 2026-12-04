import * as admin from 'firebase-admin';
import * as functions from 'firebase-functions/v1';
import {
  aplicarQrSesion,
  aplicarTickGps,
  draftSesionInicio,
  DURACION_SESION_MS,
  normPhoneRonda,
} from './rondaSesionMotor';
import {
  buscarSesionActivaPorEmpleado,
  cargarRonda,
  cerrarSesionIncompleta,
  crearSesionDoc,
  persistirSesionYMarcas,
  registrarCierreIncompletaLibro,
  resolverPhoneEmpleado,
  rondaDefaultDelObjetivo,
} from './rondaSesionPersist';
import { extraerPayloadQrRonda, puntosActivos } from './rondasLogic';
import type { CanalMarcaRonda } from './rondasTypes';

function assertAuth(context: functions.https.CallableContext): string {
  if (!context.auth?.uid) {
    throw new functions.https.HttpsError('unauthenticated', 'Autenticación requerida');
  }
  return context.auth.uid;
}

function claimEmpresa(context: functions.https.CallableContext): string {
  const c = context.auth?.token as Record<string, unknown> | undefined;
  return String(c?.empresaId || '').trim();
}

function canalDe(raw: unknown): CanalMarcaRonda {
  const v = String(raw || '').toUpperCase();
  if (v === 'APP' || v === 'WA' || v === 'LIBRO' || v === 'WEB') return v;
  return 'APP';
}

function turnoEstaPresente(data: FirebaseFirestore.DocumentData | undefined): boolean {
  if (!data) return false;
  if (data.isPresent === true) return true;
  return String(data.status || '').toUpperCase() === 'PRESENT';
}

/** Exige turno fichado presente en el objetivo (salvo retomar sesión ya activa). */
async function assertEmpleadoPresenteEnObjetivo(
  db: FirebaseFirestore.Firestore,
  input: { empresaId: string; employeeId: string; objectiveId: string; shiftId?: string },
): Promise<void> {
  const shiftId = String(input.shiftId || '').trim();
  if (shiftId) {
    const snap = await db.collection('turnos').doc(shiftId).get();
    const data = snap.data();
    if (
      snap.exists
      && String(data?.employeeId || data?.empleadoId || '').trim() === input.employeeId
      && String(data?.objectiveId || '').trim() === input.objectiveId
      && turnoEstaPresente(data)
    ) {
      return;
    }
  }

  const now = Date.now();
  const windowStart = admin.firestore.Timestamp.fromMillis(now - 16 * 60 * 60 * 1000);
  const windowEnd = admin.firestore.Timestamp.fromMillis(now + 8 * 60 * 60 * 1000);
  const snap = await db
    .collection('turnos')
    .where('employeeId', '==', input.employeeId)
    .where('startTime', '>=', windowStart)
    .where('startTime', '<=', windowEnd)
    .limit(40)
    .get();

  const ok = snap.docs.some((d) => {
    const data = d.data();
    if (String(data.empresaId || '').trim() && String(data.empresaId).trim() !== input.empresaId) {
      return false;
    }
    if (String(data.objectiveId || '').trim() !== input.objectiveId) return false;
    const status = String(data.status || '').toUpperCase();
    if (status === 'CANCELLED' || status === 'INACTIVE') return false;
    return turnoEstaPresente(data);
  });

  if (!ok) {
    throw new functions.https.HttpsError(
      'failed-precondition',
      'Marcá Presente en el objetivo antes de iniciar la ronda.',
    );
  }
}

/** Inicia track GPS/QR (~30 min). Cancela/expira no toca otras sesiones activas del mismo empleado+objetivo. */
export const rondaSesionStart = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 60, memory: '256MB' })
  .https.onCall(async (data, context) => {
    const uid = assertAuth(context);
    const db = admin.firestore();
    const empresaId = String(data?.empresaId || claimEmpresa(context) || '').trim();
    const objectiveId = String(data?.objectiveId || '').trim();
    const rondaIdIn = String(data?.rondaId || '').trim();
    const employeeId = String(data?.employeeId || '').trim();
    const empleadoNombre = String(data?.empleadoNombre || '').trim() || 'Guardia';
    const canal = canalDe(data?.canal);
    const phoneOverride = data?.phone != null ? normPhoneRonda(data.phone) : '';

    if (!empresaId || !objectiveId || !employeeId) {
      throw new functions.https.HttpsError('invalid-argument', 'Falta empresa, objetivo o empleado');
    }

    const claimEmp = claimEmpresa(context);
    const role = String(context.auth?.token?.role || '').toUpperCase();
    const isSysAdmin =
      ['ADMIN', 'SUPER_ADMIN', 'SUPERADMIN'].includes(role)
      || !!context.auth?.token?.allEmpresas;
    if (claimEmp && claimEmp !== empresaId && !isSysAdmin) {
      throw new functions.https.HttpsError('permission-denied', 'Empresa no autorizada');
    }

    const resumeOnly = data?.resumeOnly === true;
    const prev = await buscarSesionActivaPorEmpleado(db, empresaId, employeeId, objectiveId);
    if (prev) {
      const phoneNorm = phoneOverride || (await resolverPhoneEmpleado(db, employeeId));
      const patch: Record<string, unknown> = {
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      };
      if (phoneNorm && !prev.phoneNorm) patch.phoneNorm = phoneNorm;
      let expiresAtMs = Number(prev.expiresAtMs) || 0;
      const restante = expiresAtMs - Date.now();
      if (restante < 10 * 60_000) {
        expiresAtMs = Date.now() + DURACION_SESION_MS;
        patch.expiresAtMs = expiresAtMs;
      }
      if (Object.keys(patch).length > 1) {
        await db.collection('ronda_sesiones').doc(prev.id!).update(patch);
      }
      return {
        ok: true,
        reused: true,
        sesionId: prev.id,
        expiresAtMs,
        puntosHechos: prev.puntosHechos || [],
        estado: prev.estado,
        rondaId: prev.rondaId || null,
        rondaNombre: prev.rondaNombre || null,
      };
    }
    if (resumeOnly) {
      return {
        ok: true,
        reused: false,
        sesionId: null,
        expiresAtMs: null,
        puntosHechos: [],
        estado: null,
      };
    }

    await assertEmpleadoPresenteEnObjetivo(db, {
      empresaId,
      employeeId,
      objectiveId,
      shiftId: data?.shiftId ? String(data.shiftId) : undefined,
    });

    let ronda = rondaIdIn ? await cargarRonda(db, rondaIdIn) : null;
    if (!ronda) ronda = await rondaDefaultDelObjetivo(db, empresaId, objectiveId);
    if (!ronda) {
      throw new functions.https.HttpsError('not-found', 'No hay circuito activo en este objetivo');
    }
    if (ronda.empresaId !== empresaId || ronda.objectiveId !== objectiveId) {
      throw new functions.https.HttpsError('failed-precondition', 'La ronda no pertenece al objetivo');
    }

    const phoneNorm = phoneOverride || (await resolverPhoneEmpleado(db, employeeId));
    const nowMs = Date.now();
    const draft = draftSesionInicio({
      empresaId,
      clientId: ronda.clientId,
      clientName: ronda.clientName,
      objectiveId,
      objectiveName: ronda.objectiveName,
      rondaId: ronda.id,
      rondaNombre: ronda.nombre,
      employeeId,
      empleadoNombre,
      shiftId: data?.shiftId ? String(data.shiftId) : undefined,
      phoneNorm: phoneNorm || undefined,
      canalInicio: canal,
      nowMs,
      duracionMs: Number(data?.duracionMs) > 0 ? Number(data.duracionMs) : DURACION_SESION_MS,
      createdByUid: uid,
    });

    const sesionId = await crearSesionDoc(db, draft);
    return {
      ok: true,
      reused: false,
      sesionId,
      expiresAtMs: draft.expiresAtMs,
      puntosHechos: [],
      estado: 'ACTIVA',
      phoneNorm: draft.phoneNorm || null,
      rondaId: ronda.id,
      rondaNombre: ronda.nombre,
    };
  });

export const rondaSesionGpsTick = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 60, memory: '256MB' })
  .https.onCall(async (data, context) => {
    assertAuth(context);
    const db = admin.firestore();
    const sesionId = String(data?.sesionId || '').trim();
    const lat = Number(data?.lat);
    const lng = Number(data?.lng);
    const canal = canalDe(data?.canal);

    if (!sesionId || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new functions.https.HttpsError('invalid-argument', 'Falta sesionId o coordenadas');
    }

    const ref = db.collection('ronda_sesiones').doc(sesionId);
    const snap = await ref.get();
    if (!snap.exists) throw new functions.https.HttpsError('not-found', 'Sesión no encontrada');
    const sesion = { ...(snap.data() as import('./rondasTypes').RondaSesion), id: snap.id };
    const ronda = await cargarRonda(db, sesion.rondaId);
    if (!ronda) throw new functions.https.HttpsError('not-found', 'Ronda no encontrada');

    const nowMs = Date.now();
    const result = aplicarTickGps({
      sesion,
      ronda,
      coords: { lat, lng },
      nowMs,
      canal,
    });
    await persistirSesionYMarcas(db, sesionId, result.sesion, result.nuevasMarcas);
    if (result.vencida && result.sesion.estado === 'INCOMPLETA') {
      await registrarCierreIncompletaLibro(db, sesionId, result.sesion, {
        reason: 'TIMEOUT',
        nowMs,
        puntosTotal: puntosActivos(ronda).length,
      });
    }

    return {
      ok: true,
      estado: result.sesion.estado,
      vencida: result.vencida,
      puntosHechos: result.sesion.puntosHechos,
      nuevasMarcas: result.nuevasMarcas.map((m) => ({
        puntoId: m.puntoId,
        puntoNombre: m.puntoNombre,
        validacion: m.validacion,
      })),
      expiresAtMs: result.sesion.expiresAtMs,
    };
  });

export const rondaSesionQr = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 60, memory: '256MB' })
  .https.onCall(async (data, context) => {
    assertAuth(context);
    const db = admin.firestore();
    const sesionId = String(data?.sesionId || '').trim();
    const qrPayload =
      extraerPayloadQrRonda(String(data?.qrPayload || data?.qrUrl || ''))
      || String(data?.qrPayload || '').trim();
    const canal = canalDe(data?.canal);
    const lat = data?.lat != null ? Number(data.lat) : NaN;
    const lng = data?.lng != null ? Number(data.lng) : NaN;
    const coords =
      Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;

    if (!sesionId || !qrPayload) {
      throw new functions.https.HttpsError('invalid-argument', 'Falta sesionId o QR');
    }

    const ref = db.collection('ronda_sesiones').doc(sesionId);
    const snap = await ref.get();
    if (!snap.exists) throw new functions.https.HttpsError('not-found', 'Sesión no encontrada');
    const sesion = { ...(snap.data() as import('./rondasTypes').RondaSesion), id: snap.id };
    const ronda = await cargarRonda(db, sesion.rondaId);
    if (!ronda) throw new functions.https.HttpsError('not-found', 'Ronda no encontrada');

    const result = aplicarQrSesion({
      sesion,
      ronda,
      qrPayload,
      coords,
      nowMs: Date.now(),
      canal,
    });
    const nowMs = Date.now();
    const nuevas = result.marca ? [result.marca] : [];
    await persistirSesionYMarcas(db, sesionId, result.sesion, nuevas);
    if (result.vencida && result.sesion.estado === 'INCOMPLETA') {
      await registrarCierreIncompletaLibro(db, sesionId, result.sesion, {
        reason: 'TIMEOUT',
        nowMs,
        puntosTotal: puntosActivos(ronda).length,
      });
    }

    return {
      ok: result.ok,
      estado: result.sesion.estado,
      validacion: result.validacion,
      mensaje: result.mensaje || null,
      marca: result.marca
        ? { puntoId: result.marca.puntoId, puntoNombre: result.marca.puntoNombre }
        : null,
      puntosHechos: result.sesion.puntosHechos,
    };
  });

export const rondaSesionEnd = functions
  .region('us-central1')
  .runWith({ timeoutSeconds: 30, memory: '256MB' })
  .https.onCall(async (data, context) => {
    assertAuth(context);
    const db = admin.firestore();
    const sesionId = String(data?.sesionId || '').trim();
    if (!sesionId) throw new functions.https.HttpsError('invalid-argument', 'Falta sesionId');
    const snap = await db.collection('ronda_sesiones').doc(sesionId).get();
    if (!snap.exists) throw new functions.https.HttpsError('not-found', 'Sesión no encontrada');
    const dataSesion = snap.data() || {};
    let puntosTotal: number | null = null;
    const rondaId = String(dataSesion.rondaId || '').trim();
    if (rondaId) {
      const ronda = await cargarRonda(db, rondaId);
      if (ronda) puntosTotal = puntosActivos(ronda).length;
    }
    const cierre = await cerrarSesionIncompleta(db, sesionId, {
      reason: 'MANUAL',
      nowMs: Date.now(),
      puntosTotal,
    });
    return { ok: true, estado: cierre.estado };
  });
