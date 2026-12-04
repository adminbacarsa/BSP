/**
 * Persistencia de sesiones de ronda + escritura de marcas en libro_guardia.
 */
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import type { MarcaSesionRonda, ObjetivoRonda, RondaSesion } from './rondasTypes';
import { puntosActivos } from './rondasLogic';

export const RONDA_SESIONES = 'ronda_sesiones';
export const OBJETIVO_RONDAS = 'objetivo_rondas';

export function cleanPuntosRonda(raw: unknown): ObjetivoRonda['puntos'] {
  const list = Array.isArray(raw) ? raw : [];
  return list.map((item, idx) => {
    const p = (item || {}) as Record<string, unknown>;
    return {
      id: String(p.id || '').trim(),
      nombre: String(p.nombre || '').trim() || `Punto ${idx + 1}`,
      orden: Number(p.orden) || idx + 1,
      activo: p.activo !== false,
      modo: (p.modo as ObjetivoRonda['puntos'][0]['modo']) || 'qr_o_gps',
      lat: p.lat == null || !Number.isFinite(Number(p.lat)) ? null : Number(p.lat),
      lng: p.lng == null || !Number.isFinite(Number(p.lng)) ? null : Number(p.lng),
      radioM: Number(p.radioM) > 0 ? Number(p.radioM) : 10,
      qrToken: String(p.qrToken || '').trim(),
    };
  });
}

export async function cargarRonda(
  db: FirebaseFirestore.Firestore,
  rondaId: string,
): Promise<(ObjetivoRonda & { id: string }) | null> {
  const snap = await db.collection(OBJETIVO_RONDAS).doc(rondaId).get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  if (data.activo === false) return null;
  return {
    id: snap.id,
    empresaId: String(data.empresaId || '').trim(),
    clientId: String(data.clientId || '').trim(),
    clientName: String(data.clientName || '').trim(),
    objectiveId: String(data.objectiveId || '').trim(),
    objectiveName: String(data.objectiveName || '').trim(),
    nombre: String(data.nombre || 'Ronda').trim(),
    activo: true,
    frecuenciaMinutos:
      data.frecuenciaMinutos == null || Number(data.frecuenciaMinutos) <= 0
        ? null
        : Number(data.frecuenciaMinutos),
    ...(data.horaInicio ? { horaInicio: String(data.horaInicio).trim() } : {}),
    ...(data.medioDesplazamiento
      ? { medioDesplazamiento: String(data.medioDesplazamiento).trim().toUpperCase() as ObjetivoRonda['medioDesplazamiento'] }
      : {}),
    puntos: cleanPuntosRonda(data.puntos),
  };
}

export async function buscarSesionActivaPorPhone(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  phoneNorm: string,
): Promise<(RondaSesion & { id: string }) | null> {
  const phone = String(phoneNorm || '').trim();
  if (!empresaId || !phone) return null;
  const snap = await db
    .collection(RONDA_SESIONES)
    .where('empresaId', '==', empresaId)
    .where('phoneNorm', '==', phone)
    .where('estado', '==', 'ACTIVA')
    .limit(5)
    .get();
  if (snap.empty) return null;
  const now = Date.now();
  let best: (RondaSesion & { id: string }) | null = null;
  for (const d of snap.docs) {
    const data = d.data() as RondaSesion;
    if (Number(data.expiresAtMs || 0) < now) {
      void cerrarSesionIncompleta(db, d.id, { reason: 'TIMEOUT', nowMs: now });
      continue;
    }
    const row = { ...data, id: d.id };
    if (!best || Number(row.startedAtMs) > Number(best.startedAtMs)) best = row;
  }
  return best;
}

/** Sesiones ACTIVA no vencidas del objetivo (para auto-marcar QR sin pedir celular). */
export async function buscarSesionesActivasPorObjetivo(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  objectiveId: string,
): Promise<Array<RondaSesion & { id: string }>> {
  const emp = String(empresaId || '').trim();
  const obj = String(objectiveId || '').trim();
  if (!emp || !obj) return [];
  const snap = await db
    .collection(RONDA_SESIONES)
    .where('empresaId', '==', emp)
    .where('objectiveId', '==', obj)
    .where('estado', '==', 'ACTIVA')
    .limit(20)
    .get();
  if (snap.empty) return [];
  const now = Date.now();
  const out: Array<RondaSesion & { id: string }> = [];
  for (const d of snap.docs) {
    const data = d.data() as RondaSesion;
    if (Number(data.expiresAtMs || 0) < now) {
      void cerrarSesionIncompleta(db, d.id, { reason: 'TIMEOUT', nowMs: now });
      continue;
    }
    out.push({ ...data, id: d.id });
  }
  out.sort((a, b) => Number(b.startedAtMs || 0) - Number(a.startedAtMs || 0));
  return out;
}

export async function buscarSesionActivaPorEmpleado(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  employeeId: string,
  objectiveId?: string,
): Promise<(RondaSesion & { id: string }) | null> {
  const emp = String(employeeId || '').trim();
  if (!empresaId || !emp) return null;
  let q: FirebaseFirestore.Query = db
    .collection(RONDA_SESIONES)
    .where('empresaId', '==', empresaId)
    .where('employeeId', '==', emp)
    .where('estado', '==', 'ACTIVA');
  if (objectiveId) {
    q = q.where('objectiveId', '==', objectiveId);
  }
  const snap = await q.limit(5).get();
  if (snap.empty) return null;
  const now = Date.now();
  let best: (RondaSesion & { id: string }) | null = null;
  for (const d of snap.docs) {
    const data = d.data() as RondaSesion;
    if (Number(data.expiresAtMs || 0) < now) {
      void cerrarSesionIncompleta(db, d.id, { reason: 'TIMEOUT', nowMs: now });
      continue;
    }
    const row = { ...data, id: d.id };
    if (!best || Number(row.startedAtMs) > Number(best.startedAtMs)) best = row;
  }
  return best;
}

export function sesionToFirestorePatch(sesion: RondaSesion): Record<string, unknown> {
  return {
    estado: sesion.estado,
    lastGpsAtMs: sesion.lastGpsAtMs ?? null,
    lastLat: sesion.lastLat ?? null,
    lastLng: sesion.lastLng ?? null,
    puntosHechos: sesion.puntosHechos || [],
    marcas: sesion.marcas || [],
    dwellByPunto: sesion.dwellByPunto || {},
    ...(sesion.completedAtMs != null ? { completedAtMs: sesion.completedAtMs } : {}),
    ...(sesion.endedAtMs != null ? { endedAtMs: sesion.endedAtMs } : {}),
    ...(sesion.closedReason != null ? { closedReason: sesion.closedReason } : {}),
    updatedAt: FieldValue.serverTimestamp(),
  };
}

/** Doc idempotente en libro_guardia para el cierre incompleto de una sesión. */
export function libroCierreIncompletaId(sesionId: string): string {
  return `ronda_cierre_${String(sesionId || '').trim()}`;
}

export async function registrarCierreIncompletaLibro(
  db: FirebaseFirestore.Firestore,
  sesionId: string,
  sesion: {
    empresaId: string;
    clientId?: string;
    clientName?: string;
    objectiveId: string;
    objectiveName?: string;
    shiftId?: string;
    employeeId?: string;
    empleadoNombre?: string;
    canalInicio?: string;
    rondaId: string;
    rondaNombre?: string;
    puntosHechos?: string[];
  },
  opts: { reason: 'MANUAL' | 'TIMEOUT'; nowMs: number; puntosTotal?: number | null },
): Promise<void> {
  const hechos = Array.isArray(sesion.puntosHechos) ? sesion.puntosHechos.length : 0;
  const total = opts.puntosTotal != null && opts.puntosTotal > 0 ? opts.puntosTotal : null;
  const score = total != null ? `${hechos}/${total}` : `${hechos} pts`;
  const motivo = opts.reason === 'TIMEOUT' ? 'tiempo agotado' : 'cerrada en App/WA';
  const nombre = String(sesion.empleadoNombre || 'Guardia').trim() || 'Guardia';
  await db
    .collection('libro_guardia')
    .doc(libroCierreIncompletaId(sesionId))
    .set(
      {
        type: 'ronda',
        etiqueta: 'RONDA',
        gravedad: 'MEDIA',
        text: `Ronda incompleta · ${score} · ${motivo} · ${nombre}`,
        empresaId: sesion.empresaId,
        objectiveId: sesion.objectiveId,
        clientId: sesion.clientId || '',
        clientName: sesion.clientName || '',
        objetivoNombre: sesion.objectiveName || '',
        shiftId: sesion.shiftId || '',
        employeeId: sesion.employeeId || '',
        empleadoNombre: nombre,
        origen: sesion.canalInicio === 'WA' ? 'WA_RONDA' : 'RONDA_SESION',
        rondaId: sesion.rondaId,
        rondaNombre: sesion.rondaNombre || '',
        rondaSesionId: sesionId,
        rondaVueltaId: sesionId,
        validacion: 'INCOMPLETA',
        sesionEstado: 'INCOMPLETA',
        closedReason: opts.reason,
        puntosHechosCount: hechos,
        ...(total != null ? { puntosTotal: total } : {}),
        createdAt: FieldValue.serverTimestamp(),
        createdAtMs: opts.nowMs,
      },
      { merge: true },
    );
}

/**
 * Cierra una sesión ACTIVA como INCOMPLETA (Detener App, cancel WA, timeout).
 * Idempotente si ya no está ACTIVA.
 */
export async function cerrarSesionIncompleta(
  db: FirebaseFirestore.Firestore,
  sesionId: string,
  opts: { reason: 'MANUAL' | 'TIMEOUT'; nowMs?: number; puntosTotal?: number | null },
): Promise<{ ok: boolean; estado: string }> {
  const id = String(sesionId || '').trim();
  if (!id) return { ok: false, estado: 'INVALID' };
  const nowMs = opts.nowMs ?? Date.now();
  const ref = db.collection(RONDA_SESIONES).doc(id);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, estado: 'NOT_FOUND' };
  const data = snap.data() || {};
  const estado = String(data.estado || '');
  if (estado !== 'ACTIVA') return { ok: true, estado };

  await ref.update({
    estado: 'INCOMPLETA',
    endedAtMs: nowMs,
    closedReason: opts.reason,
    updatedAt: FieldValue.serverTimestamp(),
  });

  await registrarCierreIncompletaLibro(
    db,
    id,
    {
      empresaId: String(data.empresaId || ''),
      clientId: data.clientId ? String(data.clientId) : '',
      clientName: data.clientName ? String(data.clientName) : '',
      objectiveId: String(data.objectiveId || ''),
      objectiveName: data.objectiveName ? String(data.objectiveName) : '',
      shiftId: data.shiftId ? String(data.shiftId) : '',
      employeeId: data.employeeId ? String(data.employeeId) : '',
      empleadoNombre: data.empleadoNombre ? String(data.empleadoNombre) : '',
      canalInicio: data.canalInicio ? String(data.canalInicio) : '',
      rondaId: String(data.rondaId || ''),
      rondaNombre: data.rondaNombre ? String(data.rondaNombre) : '',
      puntosHechos: Array.isArray(data.puntosHechos) ? data.puntosHechos.map(String) : [],
    },
    { reason: opts.reason, nowMs, puntosTotal: opts.puntosTotal },
  );

  return { ok: true, estado: 'INCOMPLETA' };
}

export async function persistirSesionYMarcas(
  db: FirebaseFirestore.Firestore,
  sesionId: string,
  sesion: RondaSesion,
  nuevasMarcas: MarcaSesionRonda[],
): Promise<void> {
  const batch = db.batch();
  const ref = db.collection(RONDA_SESIONES).doc(sesionId);
  batch.update(ref, sesionToFirestorePatch(sesion));

  for (const marca of nuevasMarcas) {
    const libroRef = db.collection('libro_guardia').doc();
    batch.set(libroRef, {
      type: 'ronda',
      etiqueta: 'RONDA',
      gravedad: 'BAJA',
      text: `Ronda · ${marca.puntoNombre} (${marca.origen || marca.canal}) · ${marca.validacion}`,
      empresaId: sesion.empresaId,
      objectiveId: sesion.objectiveId,
      clientId: sesion.clientId || '',
      clientName: sesion.clientName || '',
      objetivoNombre: sesion.objectiveName || '',
      shiftId: sesion.shiftId || '',
      employeeId: sesion.employeeId || '',
      empleadoNombre: sesion.empleadoNombre || '',
      origen: sesion.canalInicio === 'WA' ? 'WA_RONDA' : 'RONDA_SESION',
      rondaId: sesion.rondaId,
      rondaNombre: sesion.rondaNombre,
      puntoRondaId: marca.puntoId,
      puntoRondaNombre: marca.puntoNombre,
      rondaSesionId: sesionId,
      rondaVueltaId: sesionId,
      validacion: marca.validacion,
      canal: marca.canal,
      ...(marca.distanciaM != null ? { distanciaM: marca.distanciaM } : {}),
      ...(marca.lat != null && marca.lng != null ? { lat: marca.lat, lng: marca.lng } : {}),
      createdAt: FieldValue.serverTimestamp(),
      createdAtMs: marca.atMs,
    });
  }

  await batch.commit();
}

export async function crearSesionDoc(
  db: FirebaseFirestore.Firestore,
  draft: Omit<RondaSesion, 'id'>,
): Promise<string> {
  const ref = await db.collection(RONDA_SESIONES).add({
    ...draft,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return ref.id;
}

export async function resolverPhoneEmpleado(
  db: FirebaseFirestore.Firestore,
  employeeId: string,
): Promise<string> {
  const id = String(employeeId || '').trim();
  if (!id) return '';
  const snap = await db.collection('empleados').doc(id).get();
  if (!snap.exists) return '';
  const data = snap.data() || {};
  const raw = data.phone || data.telefono || data.celular || '';
  return String(raw || '').replace(/\D/g, '').replace(/^549/, '').replace(/^0+/, '');
}

function mapRondaDoc(
  d: FirebaseFirestore.QueryDocumentSnapshot,
): (ObjetivoRonda & { id: string }) | null {
  const data = d.data();
  const row: ObjetivoRonda & { id: string } = {
    id: d.id,
    empresaId: String(data.empresaId || '').trim(),
    clientId: String(data.clientId || '').trim(),
    clientName: String(data.clientName || '').trim(),
    objectiveId: String(data.objectiveId || '').trim(),
    objectiveName: String(data.objectiveName || '').trim(),
    nombre: String(data.nombre || 'Ronda').trim(),
    activo: true,
    frecuenciaMinutos:
      data.frecuenciaMinutos == null || Number(data.frecuenciaMinutos) <= 0
        ? null
        : Number(data.frecuenciaMinutos),
    ...(data.horaInicio ? { horaInicio: String(data.horaInicio).trim() } : {}),
    ...(data.medioDesplazamiento
      ? {
          medioDesplazamiento: String(data.medioDesplazamiento)
            .trim()
            .toUpperCase() as ObjetivoRonda['medioDesplazamiento'],
        }
      : {}),
    puntos: cleanPuntosRonda(data.puntos),
  };
  if (!puntosActivos(row).length) return null;
  return row;
}

/** Circuitos activos con al menos un punto (máx. 10). */
export async function listarRondasActivasObjetivo(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  objectiveId: string,
): Promise<Array<ObjetivoRonda & { id: string }>> {
  const snap = await db
    .collection(OBJETIVO_RONDAS)
    .where('empresaId', '==', empresaId)
    .where('objectiveId', '==', objectiveId)
    .where('activo', '==', true)
    .limit(10)
    .get();
  if (snap.empty) return [];
  const out: Array<ObjetivoRonda & { id: string }> = [];
  for (const d of snap.docs) {
    const row = mapRondaDoc(d);
    if (row) out.push(row);
  }
  return out;
}

export async function rondaDefaultDelObjetivo(
  db: FirebaseFirestore.Firestore,
  empresaId: string,
  objectiveId: string,
): Promise<(ObjetivoRonda & { id: string }) | null> {
  const list = await listarRondasActivasObjetivo(db, empresaId, objectiveId);
  return list[0] || null;
}

export { admin };
