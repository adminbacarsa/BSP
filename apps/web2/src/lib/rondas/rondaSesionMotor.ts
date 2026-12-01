/**
 * Motor puro de sesión de ronda: geocerca + QR.
 * Espejo en apps/functions/src/rondas/rondaSesionMotor.ts — mantener idénticos.
 */
import {
  puntoEnRadio,
  puntosActivos,
  validarMarcaPunto,
} from './rondasLogic';
import type {
  CanalMarcaRonda,
  MarcaSesionRonda,
  ObjetivoRonda,
  RondaSesion,
  ValidacionMarcaRonda,
} from './rondasTypes';

/** Duración default del track en vivo (~30 min). */
export const DURACION_SESION_MS = 30 * 60 * 1000;

/** Segundos dentro del radio antes de auto-marcar por GPS. */
export const DWELL_GPS_MS = 12_000;

export function normPhoneRonda(value: unknown): string {
  return String(value || '')
    .replace(/\D/g, '')
    .replace(/^549/, '')
    .replace(/^0+/, '');
}

export function sesionExpirada(sesion: Pick<RondaSesion, 'expiresAtMs' | 'estado'>, nowMs: number): boolean {
  if (sesion.estado !== 'ACTIVA') return sesion.estado === 'VENCIDA';
  return nowMs >= Number(sesion.expiresAtMs || 0);
}

export function modoAceptaGpsSolo(modo: string | undefined): boolean {
  return modo === 'gps' || modo === 'qr_o_gps';
}

export function draftSesionInicio(input: {
  empresaId: string;
  clientId: string;
  clientName: string;
  objectiveId: string;
  objectiveName: string;
  rondaId: string;
  rondaNombre: string;
  employeeId: string;
  empleadoNombre: string;
  shiftId?: string;
  phoneNorm?: string;
  canalInicio: CanalMarcaRonda;
  nowMs: number;
  duracionMs?: number;
  createdByUid?: string;
}): Omit<RondaSesion, 'id'> {
  const dur = input.duracionMs != null && input.duracionMs > 0 ? input.duracionMs : DURACION_SESION_MS;
  const phone = input.phoneNorm ? normPhoneRonda(input.phoneNorm) : '';
  return {
    empresaId: String(input.empresaId || '').trim(),
    clientId: String(input.clientId || '').trim(),
    clientName: String(input.clientName || '').trim(),
    objectiveId: String(input.objectiveId || '').trim(),
    objectiveName: String(input.objectiveName || '').trim(),
    rondaId: String(input.rondaId || '').trim(),
    rondaNombre: String(input.rondaNombre || '').trim() || 'Ronda',
    employeeId: String(input.employeeId || '').trim(),
    empleadoNombre: String(input.empleadoNombre || '').trim(),
    ...(input.shiftId ? { shiftId: String(input.shiftId).trim() } : {}),
    ...(phone ? { phoneNorm: phone } : {}),
    canalInicio: input.canalInicio,
    estado: 'ACTIVA',
    startedAtMs: input.nowMs,
    expiresAtMs: input.nowMs + dur,
    lastGpsAtMs: null,
    lastLat: null,
    lastLng: null,
    puntosHechos: [],
    marcas: [],
    dwellByPunto: {},
    ...(input.createdByUid ? { createdByUid: input.createdByUid } : {}),
  };
}

function clonarSesion(s: RondaSesion): RondaSesion {
  return {
    ...s,
    puntosHechos: [...(s.puntosHechos || [])],
    marcas: [...(s.marcas || [])],
    dwellByPunto: { ...(s.dwellByPunto || {}) },
  };
}

function marcarCompletaSiCorresponde(sesion: RondaSesion, ronda: ObjetivoRonda): void {
  const activos = puntosActivos(ronda);
  if (!activos.length) return;
  const hechos = new Set(sesion.puntosHechos || []);
  if (activos.every((p) => hechos.has(p.id))) {
    sesion.estado = 'COMPLETA';
  }
}

export type ResultadoTickGps = {
  sesion: RondaSesion;
  nuevasMarcas: MarcaSesionRonda[];
  vencida: boolean;
};

/**
 * Aplica un tick de GPS. Auto-marca puntos cuyo modo acepta GPS solo
 * cuando el guardia permanece `dwellMs` dentro del radio.
 */
export function aplicarTickGps(input: {
  sesion: RondaSesion;
  ronda: ObjetivoRonda;
  coords: { lat: number; lng: number };
  nowMs: number;
  canal: CanalMarcaRonda;
  dwellMs?: number;
}): ResultadoTickGps {
  const sesion = clonarSesion(input.sesion);
  const nuevasMarcas: MarcaSesionRonda[] = [];
  const dwellMs = input.dwellMs != null && input.dwellMs >= 0 ? input.dwellMs : DWELL_GPS_MS;

  if (sesion.estado !== 'ACTIVA') {
    return { sesion, nuevasMarcas, vencida: sesion.estado === 'VENCIDA' };
  }
  if (sesionExpirada(sesion, input.nowMs)) {
    sesion.estado = 'VENCIDA';
    return { sesion, nuevasMarcas, vencida: true };
  }

  const lat = Number(input.coords.lat);
  const lng = Number(input.coords.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { sesion, nuevasMarcas, vencida: false };
  }

  sesion.lastGpsAtMs = input.nowMs;
  sesion.lastLat = lat;
  sesion.lastLng = lng;

  const hechos = new Set(sesion.puntosHechos || []);
  const dwell = sesion.dwellByPunto || {};
  sesion.dwellByPunto = dwell;

  for (const punto of puntosActivos(input.ronda)) {
    if (hechos.has(punto.id)) {
      delete dwell[punto.id];
      continue;
    }
    if (!modoAceptaGpsSolo(punto.modo)) {
      delete dwell[punto.id];
      continue;
    }
    const geo = puntoEnRadio(punto, { lat, lng });
    if (!geo.ok) {
      delete dwell[punto.id];
      continue;
    }
    if (dwell[punto.id] == null) {
      dwell[punto.id] = input.nowMs;
    }
    if (input.nowMs - dwell[punto.id] < dwellMs) continue;

    const validacion: ValidacionMarcaRonda =
      punto.modo === 'gps' ? 'OK' : 'SOLO_GPS';
    const marca: MarcaSesionRonda = {
      puntoId: punto.id,
      puntoNombre: punto.nombre,
      atMs: input.nowMs,
      canal: input.canal,
      validacion,
      lat,
      lng,
      distanciaM: geo.distanciaM,
      origen: 'GPS_GEOCERCA',
    };
    nuevasMarcas.push(marca);
    sesion.marcas.push(marca);
    sesion.puntosHechos.push(punto.id);
    hechos.add(punto.id);
    delete dwell[punto.id];
  }

  marcarCompletaSiCorresponde(sesion, input.ronda);
  return { sesion, nuevasMarcas, vencida: false };
}

export type ResultadoQrSesion = {
  ok: boolean;
  sesion: RondaSesion;
  marca?: MarcaSesionRonda;
  validacion: ValidacionMarcaRonda;
  mensaje?: string;
  vencida: boolean;
};

/**
 * Aplica un QR (texto o decodificado de foto) a la sesión activa.
 */
export function aplicarQrSesion(input: {
  sesion: RondaSesion;
  ronda: ObjetivoRonda;
  qrPayload: string;
  coords?: { lat: number; lng: number } | null;
  nowMs: number;
  canal: CanalMarcaRonda;
}): ResultadoQrSesion {
  const sesion = clonarSesion(input.sesion);

  if (sesion.estado !== 'ACTIVA') {
    return {
      ok: false,
      sesion,
      validacion: 'QR_INVALIDO',
      mensaje: 'La sesión no está activa',
      vencida: sesion.estado === 'VENCIDA',
    };
  }
  if (sesionExpirada(sesion, input.nowMs)) {
    sesion.estado = 'VENCIDA';
    return {
      ok: false,
      sesion,
      validacion: 'QR_INVALIDO',
      mensaje: 'La sesión venció',
      vencida: true,
    };
  }

  const activos = puntosActivos(input.ronda);
  const match = activos.find((p) => {
    const res = validarMarcaPunto({
      punto: p,
      empresaId: sesion.empresaId,
      objectiveId: sesion.objectiveId,
      qrPayload: input.qrPayload,
      coords: input.coords ?? (sesion.lastLat != null && sesion.lastLng != null
        ? { lat: sesion.lastLat, lng: sesion.lastLng }
        : null),
    });
    return res.qrOk;
  });

  if (!match) {
    return {
      ok: false,
      sesion,
      validacion: 'QR_INVALIDO',
      mensaje: 'El QR no corresponde a un punto de esta ronda',
      vencida: false,
    };
  }

  if ((sesion.puntosHechos || []).includes(match.id)) {
    return {
      ok: true,
      sesion,
      validacion: 'OK',
      mensaje: `«${match.nombre}» ya estaba marcado`,
      vencida: false,
    };
  }

  const coords =
    input.coords
    ?? (sesion.lastLat != null && sesion.lastLng != null
      ? { lat: sesion.lastLat, lng: sesion.lastLng }
      : null);

  const res = validarMarcaPunto({
    punto: match,
    empresaId: sesion.empresaId,
    objectiveId: sesion.objectiveId,
    qrPayload: input.qrPayload,
    coords,
  });

  if (!res.ok) {
    return {
      ok: false,
      sesion,
      validacion: res.validacion,
      mensaje: res.mensaje,
      vencida: false,
    };
  }

  const marca: MarcaSesionRonda = {
    puntoId: match.id,
    puntoNombre: match.nombre,
    atMs: input.nowMs,
    canal: input.canal,
    validacion: res.validacion,
    ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
    distanciaM: res.distanciaM,
    origen: 'QR',
  };
  sesion.marcas.push(marca);
  sesion.puntosHechos.push(match.id);
  if (sesion.dwellByPunto) delete sesion.dwellByPunto[match.id];
  marcarCompletaSiCorresponde(sesion, input.ronda);

  return { ok: true, sesion, marca, validacion: res.validacion, vencida: false };
}

export function textoIntencionIniciarRonda(raw: string): boolean {
  const t = String(raw || '').trim().toLowerCase();
  if (!t) return false;
  // «ronda», «iniciar ronda», «iniciar la ronda …», track
  return (
    /^(iniciar\s+(la\s+)?)?ronda\b/.test(t)
    || t === 'track'
    || t === 'iniciar track'
  );
}
