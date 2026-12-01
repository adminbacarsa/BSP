import type {
  EstadoCumplimientoRonda,
  MarcaRondaLite,
  ModoPuntoRonda,
  ObjetivoRonda,
  PuntoRonda,
  ResumenCumplimientoRonda,
  ValidacionMarcaRonda,
} from './rondasTypes';

export const RADIO_PUNTO_DEFAULT_M = 80;
export const QR_RONDA_PREFIX = 'COSP-RONDA';

export function nuevoIdPunto(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function nuevoQrToken(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 10; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export function puntosActivos(ronda: Pick<ObjetivoRonda, 'puntos'> | null | undefined): PuntoRonda[] {
  const list = Array.isArray(ronda?.puntos) ? ronda!.puntos : [];
  return list
    .filter((p) => p && p.activo !== false)
    .slice()
    .sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0) || a.nombre.localeCompare(b.nombre, 'es'));
}

export function etiquetaModoPunto(modo: ModoPuntoRonda): string {
  switch (modo) {
    case 'qr':
      return 'Solo QR';
    case 'gps':
      return 'Solo GPS';
    case 'qr_y_gps':
      return 'QR y GPS';
    case 'qr_o_gps':
    default:
      return 'QR o GPS';
  }
}

export function payloadQrPunto(input: {
  empresaId: string;
  objectiveId: string;
  puntoId: string;
  qrToken: string;
}): string {
  const empresaId = String(input.empresaId || '').trim();
  const objectiveId = String(input.objectiveId || '').trim();
  const puntoId = String(input.puntoId || '').trim();
  const qrToken = String(input.qrToken || '').trim();
  if (!empresaId || !objectiveId || !puntoId || !qrToken) {
    throw new Error('Falta empresa, objetivo, punto o token para el QR');
  }
  return [QR_RONDA_PREFIX, 'v1', empresaId, objectiveId, puntoId, qrToken].join('|');
}

export function parsePayloadQrPunto(raw: string): {
  empresaId: string;
  objectiveId: string;
  puntoId: string;
  qrToken: string;
} | null {
  const parts = String(raw || '').trim().split('|');
  if (parts.length !== 6) return null;
  if (parts[0] !== QR_RONDA_PREFIX || parts[1] !== 'v1') return null;
  const [, , empresaId, objectiveId, puntoId, qrToken] = parts;
  if (!empresaId || !objectiveId || !puntoId || !qrToken) return null;
  return { empresaId, objectiveId, puntoId, qrToken };
}

/**
 * Acepta pegados tipo Maps / GPS:
 * `-31.44, -64.35` · `-31.44,-64.35` · `(-31.44; -64.35)` · `-31.44 -64.35`
 */
export function parseCoordenadasPegadas(
  raw: string,
): { lat: number; lng: number } | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  const cleaned = text
    .replace(/[()\[\]]/g, ' ')
    .replace(/;/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
  // "lat, lng" o "lat lng"
  const m = cleaned.match(
    /^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/,
  );
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export function formatearCoordenadas(
  lat: number | null | undefined,
  lng: number | null | undefined,
): string {
  if (lat == null || lng == null || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
    return '';
  }
  return `${Number(lat)}, ${Number(lng)}`;
}

export function distanciaMetros(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function puntoEnRadio(
  punto: Pick<PuntoRonda, 'lat' | 'lng' | 'radioM'>,
  coords: { lat: number; lng: number } | null | undefined,
): { ok: boolean; distanciaM: number | null } {
  const lat = Number(punto.lat);
  const lng = Number(punto.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return { ok: true, distanciaM: null };
  }
  if (!coords || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) {
    return { ok: false, distanciaM: null };
  }
  const distanciaM = distanciaMetros(coords.lat, coords.lng, lat, lng);
  const radio = Number(punto.radioM) > 0 ? Number(punto.radioM) : RADIO_PUNTO_DEFAULT_M;
  return { ok: distanciaM <= radio, distanciaM: Math.round(distanciaM) };
}

/**
 * Cumplimiento de una ronda en una ventana (frecuencia o turno).
 * Marcas sin puntoRondaId no cuentan como punto del circuito.
 */
export function resumenCumplimientoRonda(input: {
  ronda: ObjetivoRonda | null | undefined;
  marcas: readonly MarcaRondaLite[];
  nowMs: number;
}): ResumenCumplimientoRonda {
  const ronda = input.ronda;
  if (!ronda || ronda.activo === false) {
    return {
      estado: 'SIN_RONDA',
      puntosActivos: 0,
      puntosHechos: 0,
      faltan: [],
      ultimaMarcaMs: null,
      ventanaMs: null,
    };
  }

  const activos = puntosActivos(ronda);
  if (!activos.length) {
    return {
      estado: 'SIN_PUNTOS',
      puntosActivos: 0,
      puntosHechos: 0,
      faltan: [],
      ultimaMarcaMs: null,
      ventanaMs: null,
    };
  }

  const freqMin = ronda.frecuenciaMinutos;
  const ventanaMs =
    freqMin != null && Number(freqMin) > 0 ? Number(freqMin) * 60_000 : null;
  const desdeMs = ventanaMs != null ? input.nowMs - ventanaMs : 0;

  const marcasRonda = input.marcas.filter((m) => {
    if (m.objectiveId !== ronda.objectiveId) return false;
    if (m.rondaId && ronda.id && m.rondaId !== ronda.id) return false;
    if (!m.puntoRondaId) return false;
    if (m.createdAtMs < desdeMs) return false;
    return true;
  });

  const hechos = new Set<string>();
  let ultimaMarcaMs: number | null = null;
  for (const m of marcasRonda) {
    const id = String(m.puntoRondaId || '').trim();
    if (!id) continue;
    if (!activos.some((p) => p.id === id)) continue;
    hechos.add(id);
    if (ultimaMarcaMs == null || m.createdAtMs > ultimaMarcaMs) ultimaMarcaMs = m.createdAtMs;
  }

  const faltan = activos.filter((p) => !hechos.has(p.id)).map((p) => p.nombre);
  const puntosHechos = hechos.size;
  const puntosActivosN = activos.length;

  let estado: EstadoCumplimientoRonda;
  if (puntosHechos === 0) {
    estado = 'PENDIENTE';
    if (ventanaMs != null && ultimaMarcaMs == null) {
      // sin marcas en la ventana: si la ronda exige frecuencia, sigue pendiente
      estado = 'PENDIENTE';
    }
  } else if (puntosHechos >= puntosActivosN) {
    estado = 'AL_DIA';
  } else if (ventanaMs != null && ultimaMarcaMs != null && input.nowMs - ultimaMarcaMs > ventanaMs) {
    estado = 'ATRASADA';
  } else if (puntosHechos > 0 && faltan.length > 0) {
    estado = 'EN_CURSO';
  } else {
    estado = 'INCOMPLETA';
  }

  // Si hay frecuencia y nunca se completó y ya pasó más de una ventana desde… no tenemos
  // “inicio de turno” acá: ATRASADA solo cuando hubo marcas viejas fuera de completa.
  if (
    ventanaMs != null &&
    puntosHechos > 0 &&
    puntosHechos < puntosActivosN &&
    ultimaMarcaMs != null &&
    input.nowMs - ultimaMarcaMs > ventanaMs
  ) {
    estado = 'ATRASADA';
  }

  return {
    estado,
    puntosActivos: puntosActivosN,
    puntosHechos,
    faltan,
    ultimaMarcaMs,
    ventanaMs,
  };
}

export function etiquetaEstadoCumplimiento(estado: EstadoCumplimientoRonda): string {
  switch (estado) {
    case 'SIN_RONDA':
      return 'Sin ronda';
    case 'SIN_PUNTOS':
      return 'Sin puntos';
    case 'PENDIENTE':
      return 'Pendiente';
    case 'EN_CURSO':
      return 'En curso';
    case 'AL_DIA':
      return 'Al día';
    case 'INCOMPLETA':
      return 'Incompleta';
    case 'ATRASADA':
      return 'Atrasada';
    default:
      return estado;
  }
}

export function tonoEstadoCumplimiento(
  estado: EstadoCumplimientoRonda,
): 'slate' | 'amber' | 'emerald' | 'rose' | 'indigo' {
  switch (estado) {
    case 'AL_DIA':
      return 'emerald';
    case 'EN_CURSO':
      return 'indigo';
    case 'PENDIENTE':
    case 'SIN_PUNTOS':
      return 'amber';
    case 'ATRASADA':
    case 'INCOMPLETA':
      return 'rose';
    default:
      return 'slate';
  }
}

export function crearPuntoRondaDraft(
  partial?: Partial<PuntoRonda> & { nombre?: string },
  orden = 1,
): PuntoRonda {
  return {
    id: partial?.id || nuevoIdPunto(),
    nombre: String(partial?.nombre || `Punto ${orden}`).trim() || `Punto ${orden}`,
    orden: partial?.orden ?? orden,
    activo: partial?.activo !== false,
    modo: partial?.modo || 'qr_o_gps',
    lat: partial?.lat ?? null,
    lng: partial?.lng ?? null,
    radioM: partial?.radioM && partial.radioM > 0 ? partial.radioM : RADIO_PUNTO_DEFAULT_M,
    qrToken: partial?.qrToken || nuevoQrToken(),
  };
}

export type ResultadoValidacionMarca = {
  ok: boolean;
  validacion: ValidacionMarcaRonda;
  distanciaM: number | null;
  mensaje?: string;
  qrOk: boolean;
  gpsOk: boolean;
};

/**
 * Valida una marcación según el modo del punto.
 * Política flexible: si el modo exige GPS y está fuera de radio, ok=false.
 * Si el modo es qr_o_gps, alcanza con uno de los dos.
 */
export function validarMarcaPunto(input: {
  punto: PuntoRonda;
  empresaId: string;
  objectiveId: string;
  qrPayload?: string | null;
  coords?: { lat: number; lng: number } | null;
}): ResultadoValidacionMarca {
  const punto = input.punto;
  const modo = punto.modo || 'qr_o_gps';
  let qrOk = false;
  if (input.qrPayload) {
    const parsed = parsePayloadQrPunto(input.qrPayload);
    qrOk = !!(
      parsed
      && parsed.empresaId === String(input.empresaId || '').trim()
      && parsed.objectiveId === String(input.objectiveId || '').trim()
      && parsed.puntoId === punto.id
      && parsed.qrToken === punto.qrToken
    );
  }

  const geo = puntoEnRadio(punto, input.coords);
  const gpsOk = !!input.coords && geo.ok === true;
  const distanciaM = geo.distanciaM;

  if (modo === 'qr') {
    if (qrOk) return { ok: true, validacion: 'OK', distanciaM, qrOk, gpsOk };
    return {
      ok: false,
      validacion: input.qrPayload ? 'QR_INVALIDO' : 'QR_INVALIDO',
      distanciaM,
      mensaje: input.qrPayload ? 'El QR no corresponde a este punto' : 'Escaneá el QR del punto',
      qrOk,
      gpsOk,
    };
  }

  if (modo === 'gps') {
    if (!input.coords) {
      return {
        ok: false,
        validacion: 'SIN_GPS',
        distanciaM: null,
        mensaje: 'No se pudo obtener la ubicación',
        qrOk,
        gpsOk: false,
      };
    }
    if (!gpsOk) {
      return {
        ok: false,
        validacion: 'FUERA_RADIO',
        distanciaM,
        mensaje: `Estás a más de ${punto.radioM || RADIO_PUNTO_DEFAULT_M} m del punto${distanciaM != null ? ` (${distanciaM} m)` : ''}`,
        qrOk,
        gpsOk: false,
      };
    }
    return { ok: true, validacion: 'OK', distanciaM, qrOk, gpsOk: true };
  }

  if (modo === 'qr_y_gps') {
    if (!qrOk) {
      return {
        ok: false,
        validacion: 'QR_INVALIDO',
        distanciaM,
        mensaje: input.qrPayload ? 'El QR no corresponde a este punto' : 'Escaneá el QR y confirmá GPS',
        qrOk,
        gpsOk,
      };
    }
    if (!input.coords) {
      return {
        ok: false,
        validacion: 'SIN_GPS',
        distanciaM: null,
        mensaje: 'Falta la ubicación GPS',
        qrOk,
        gpsOk: false,
      };
    }
    if (!gpsOk) {
      return {
        ok: false,
        validacion: 'FUERA_RADIO',
        distanciaM,
        mensaje: `QR ok, pero estás fuera del radio${distanciaM != null ? ` (${distanciaM} m)` : ''}`,
        qrOk,
        gpsOk: false,
      };
    }
    return { ok: true, validacion: 'OK', distanciaM, qrOk: true, gpsOk: true };
  }

  // qr_o_gps
  if (qrOk && gpsOk) return { ok: true, validacion: 'OK', distanciaM, qrOk, gpsOk };
  if (qrOk) return { ok: true, validacion: 'SOLO_QR', distanciaM, qrOk, gpsOk };
  if (gpsOk) return { ok: true, validacion: 'SOLO_GPS', distanciaM, qrOk, gpsOk: true };
  if (input.coords && !gpsOk) {
    return {
      ok: false,
      validacion: 'FUERA_RADIO',
      distanciaM,
      mensaje: `Fuera de radio${distanciaM != null ? ` (${distanciaM} m)` : ''}. Escaneá el QR o acercate.`,
      qrOk,
      gpsOk: false,
    };
  }
  return {
    ok: false,
    validacion: 'SIN_GPS',
    distanciaM: null,
    mensaje: 'Escaneá el QR o tomá GPS en el punto',
    qrOk: false,
    gpsOk: false,
  };
}
