import type {
  BandaRonda,
  DiaSemanaRonda,
  EstadoCumplimientoRonda,
  MarcaRondaLite,
  MedioDesplazamientoRonda,
  ModoPuntoRonda,
  ObjetivoRonda,
  PuntoRonda,
  ResumenCumplimientoRonda,
  ResumenRepeticionesRonda,
  ResumenTiemposRonda,
  SlotVueltaRonda,
  TramoRonda,
  ValidacionMarcaRonda,
} from './rondasTypes';

/** Radio GPS a pie (marcación geocerca). Teléfono ~5–15 m de error. */
export const RADIO_GPS_PIE_M = 10;
/** Radio GPS moto/auto. */
export const RADIO_GPS_VEHICULO_M = 20;
/** Default al crear punto: a pie. */
export const RADIO_PUNTO_DEFAULT_M = RADIO_GPS_PIE_M;
export const QR_RONDA_PREFIX = 'COSP-RONDA';
/** Velocidad a pie para estimar tramos GPS → minutos. */
export const VELOCIDAD_CAMINATA_KMH = 4;
export const VELOCIDAD_MOTO_KMH = 25;
export const VELOCIDAD_AUTO_KMH = 30;
export const MARGEN_ALERTA_DEFAULT_MIN = 5;
export const MINUTOS_EN_PUNTO_DEFAULT = 1;
export const MINUTOS_TRAMO_DEFAULT = 3;

export const DIAS_SEMANA_RONDA: Array<{ id: DiaSemanaRonda; label: string; corto: string }> = [
  { id: 1, label: 'Lunes', corto: 'Lun' },
  { id: 2, label: 'Martes', corto: 'Mar' },
  { id: 3, label: 'Miércoles', corto: 'Mié' },
  { id: 4, label: 'Jueves', corto: 'Jue' },
  { id: 5, label: 'Viernes', corto: 'Vie' },
  { id: 6, label: 'Sábado', corto: 'Sáb' },
  { id: 7, label: 'Domingo', corto: 'Dom' },
];

export const MEDIOS_RONDA: Array<{ id: MedioDesplazamientoRonda; label: string; velocidadKmh: number }> = [
  { id: 'PIE', label: 'A pie', velocidadKmh: VELOCIDAD_CAMINATA_KMH },
  { id: 'MOTO', label: 'Moto', velocidadKmh: VELOCIDAD_MOTO_KMH },
  { id: 'AUTO', label: 'Auto', velocidadKmh: VELOCIDAD_AUTO_KMH },
];

/** @deprecated Usar MEDIOS_RONDA. */
export const BANDAS_RONDA: Array<{ id: BandaRonda; label: string }> = [
  { id: 'M', label: 'Mañana (M)' },
  { id: 'T', label: 'Tarde (T)' },
  { id: 'N', label: 'Noche (N)' },
  { id: 'D12', label: 'Día 12 h' },
  { id: 'N12', label: 'Noche 12 h' },
  { id: 'RET', label: 'Retén' },
];

export function velocidadKmhMedio(medio: MedioDesplazamientoRonda | null | undefined): number {
  const m = String(medio || 'PIE').toUpperCase() as MedioDesplazamientoRonda;
  const hit = MEDIOS_RONDA.find((x) => x.id === m);
  return hit?.velocidadKmh ?? VELOCIDAD_CAMINATA_KMH;
}

export function normalizarMedioDesplazamiento(raw: unknown): MedioDesplazamientoRonda {
  const v = String(raw || '').trim().toUpperCase();
  if (v === 'MOTO' || v === 'AUTO' || v === 'PIE') return v;
  return 'PIE';
}

export function etiquetaMedioRonda(medio: MedioDesplazamientoRonda | null | undefined): string {
  const id = normalizarMedioDesplazamiento(medio);
  return MEDIOS_RONDA.find((m) => m.id === id)?.label || 'A pie';
}

/** Fallback si el punto no tiene radioM (>0). */
export function radioGpsPorMedio(medio: MedioDesplazamientoRonda | null | undefined): number {
  const id = normalizarMedioDesplazamiento(medio);
  return id === 'PIE' ? RADIO_GPS_PIE_M : RADIO_GPS_VEHICULO_M;
}

/** Radio que manda en geocerca: el del punto (editable en admin); si falta, el del medio. */
export function radioEfectivoPunto(
  punto: Pick<PuntoRonda, 'radioM'>,
  medio?: MedioDesplazamientoRonda | null,
): number {
  const r = Number(punto.radioM);
  if (Number.isFinite(r) && r > 0) return r;
  return radioGpsPorMedio(medio);
}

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

/** Base pública del endpoint de marca por QR (sin app). Override con env en build si hace falta. */
export const RONDA_QR_MARCA_BASE_URL =
  'https://us-central1-comtroldata.cloudfunctions.net/rondaQrMarca';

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

/** URL que va en el sticker: la cámara del celu abre el endpoint. */
export function urlQrPunto(
  input: {
    empresaId: string;
    objectiveId: string;
    puntoId: string;
    qrToken: string;
  },
  baseUrl: string = RONDA_QR_MARCA_BASE_URL,
): string {
  const payload = payloadQrPunto(input);
  const base = String(baseUrl || RONDA_QR_MARCA_BASE_URL).replace(/\?$/, '');
  return `${base}?p=${encodeURIComponent(payload)}`;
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
 * Acepta payload crudo COSP-RONDA|… o URL del endpoint (?p=… / ?payload=…).
 * Usar en stickers, App (cámara) y WA.
 */
export function extraerPayloadQrRonda(raw: string): string | null {
  const t = String(raw || '').trim();
  if (!t) return null;
  if (parsePayloadQrPunto(t)) return t;

  const tryParam = (value: string | null | undefined): string | null => {
    if (!value) return null;
    let v = value;
    try {
      v = decodeURIComponent(value);
    } catch {
      /* keep */
    }
    return parsePayloadQrPunto(v) ? v : null;
  };

  try {
    const u = new URL(t);
    const fromQuery =
      tryParam(u.searchParams.get('p'))
      || tryParam(u.searchParams.get('payload'))
      || tryParam(u.searchParams.get('qr'));
    if (fromQuery) return fromQuery;
  } catch {
    /* no es URL absoluta */
  }

  const q = t.match(/[?&](?:p|payload|qr)=([^&\s#]+)/i);
  if (q?.[1]) {
    const fromEmbed = tryParam(q[1]);
    if (fromEmbed) return fromEmbed;
  }

  const m = t.match(/COSP-RONDA\|v1\|[^|\s]+\|[^|\s]+\|[^|\s]+\|[^|\s]+/);
  if (m?.[0] && parsePayloadQrPunto(m[0])) return m[0];
  return null;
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
  opts?: { radioM?: number },
): { ok: boolean; distanciaM: number | null } {
  const lat = Number(punto.lat);
  const lng = Number(punto.lng);
  // Sin coords del punto no se puede validar GPS (antes devolvía ok=true y marcaba todos).
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
    return { ok: false, distanciaM: null };
  }
  if (!coords || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) {
    return { ok: false, distanciaM: null };
  }
  const distanciaM = distanciaMetros(coords.lat, coords.lng, lat, lng);
  const radio =
    opts?.radioM != null && Number(opts.radioM) > 0
      ? Number(opts.radioM)
      : Number(punto.radioM) > 0
        ? Number(punto.radioM)
        : RADIO_PUNTO_DEFAULT_M;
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
  const reps =
    ventanaMs != null
      ? resumenRepeticionesRonda({ ronda, marcas: input.marcas, nowMs: input.nowMs })
      : null;

  // Ventana de marcas: slot actual (horaInicio + N*freq); si aún no empezó, vacío.
  let desdeMs = 0;
  let hastaMs = input.nowMs + 1;
  if (reps?.slotActual) {
    desdeMs = reps.slotActual.startMs;
    hastaMs = reps.slotActual.endMs;
  } else if (reps?.inicioMs != null && input.nowMs < reps.inicioMs) {
    desdeMs = input.nowMs + 1;
    hastaMs = input.nowMs;
  } else if (ventanaMs != null) {
    desdeMs = input.nowMs - ventanaMs;
  }

  const marcasRonda = input.marcas.filter((m) => {
    if (m.objectiveId !== ronda.objectiveId) return false;
    if (m.rondaId && ronda.id && m.rondaId !== ronda.id) return false;
    if (!m.puntoRondaId) return false;
    if (m.createdAtMs < desdeMs || m.createdAtMs >= hastaMs) return false;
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

  // Última marca del día (cualquier slot) para el tablero.
  if (reps?.inicioMs != null) {
    for (const m of input.marcas) {
      if (m.objectiveId !== ronda.objectiveId) continue;
      if (m.rondaId && ronda.id && m.rondaId !== ronda.id) continue;
      if (!m.puntoRondaId || m.createdAtMs < reps.inicioMs) continue;
      if (ultimaMarcaMs == null || m.createdAtMs > ultimaMarcaMs) ultimaMarcaMs = m.createdAtMs;
    }
  }

  const faltan = activos.filter((p) => !hechos.has(p.id)).map((p) => p.nombre);
  const puntosHechos = hechos.size;
  const puntosActivosN = activos.length;
  const noRealizadas = reps?.noRealizadas ?? 0;

  // ATRASADA solo si el horario vigente ya pasó la gracia y esta vuelta no se hizo.
  // Las vueltas viejas “no hechas” se informan en contadores, no pintan demora eterna.
  const agenda = clasificarAgendaRonda({
    ronda,
    marcas: input.marcas,
    nowMs: input.nowMs,
  });

  let estado: EstadoCumplimientoRonda;
  if (agenda.demora && puntosHechos === 0) {
    estado = 'ATRASADA';
  } else if (puntosHechos === 0) {
    estado = 'PENDIENTE';
  } else if (puntosHechos >= puntosActivosN) {
    estado = 'AL_DIA';
  } else if (puntosHechos > 0 && faltan.length > 0) {
    estado = 'EN_CURSO';
  } else {
    estado = 'INCOMPLETA';
  }

  return {
    estado,
    puntosActivos: puntosActivosN,
    puntosHechos,
    faltan,
    ultimaMarcaMs,
    ventanaMs,
    vueltasEsperadas: reps?.esperadas ?? 0,
    vueltasHechas: reps?.hechas ?? 0,
    vueltasNoRealizadas: noRealizadas,
    proximaVueltaMs: reps?.proximaMs ?? null,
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
    minutosHastaSiguiente:
      partial?.minutosHastaSiguiente == null || !Number.isFinite(Number(partial.minutosHastaSiguiente))
        ? null
        : Math.max(0, Math.round(Number(partial.minutosHastaSiguiente))),
    minutosEnPunto:
      partial?.minutosEnPunto == null || !Number.isFinite(Number(partial.minutosEnPunto))
        ? null
        : Math.max(0, Math.round(Number(partial.minutosEnPunto))),
  };
}

export function parseHoraHhMm(raw: string | null | undefined): { h: number; m: number } | null {
  const t = String(raw || '').trim();
  const match = t.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return null;
  return { h: Number(match[1]), m: Number(match[2]) };
}

/** Partes de fecha/hora en Argentina para un instante UTC. */
export function partesFechaHoraAr(nowMs: number): {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
} {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(new Date(nowMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value || 0);
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour'), mi: get('minute') };
}

/**
 * Inicio de la primera vuelta del día operativo (horaInicio HH:mm AR, o 00:00 si hay frecuencia).
 * Ej.: horaInicio 08:00 → primera a las 08:00; con cada 60 min la siguiente es 09:00.
 * null si la ronda no usa reloj de frecuencia.
 */
export function inicioPrimeraVueltaMs(
  ronda: Pick<ObjetivoRonda, 'frecuenciaMinutos' | 'horaInicio'> | null | undefined,
  nowMs: number,
): number | null {
  const freq = ronda?.frecuenciaMinutos;
  if (freq == null || Number(freq) <= 0) return null;
  const ar = partesFechaHoraAr(nowMs);
  const hhmm = parseHoraHhMm(ronda?.horaInicio || '00:00') || { h: 0, m: 0 };
  // AR = UTC-3 fijo (sin DST). Construimos el instante UTC correspondiente.
  const utcMs = Date.UTC(ar.y, ar.mo - 1, ar.d, hhmm.h + 3, hhmm.m, 0, 0);
  return utcMs;
}

export function frecuenciaRondaMs(
  ronda: Pick<ObjetivoRonda, 'frecuenciaMinutos'> | null | undefined,
): number | null {
  const freq = Number(ronda?.frecuenciaMinutos);
  if (!(freq > 0)) return null;
  return freq * 60_000;
}

/** Próxima repetición: si aún no llegó horaInicio → esa; si no → inicio + (n+1)*freq. */
export function proximaVueltaMs(
  ronda: Pick<ObjetivoRonda, 'frecuenciaMinutos' | 'horaInicio'> | null | undefined,
  nowMs: number,
): number | null {
  const inicio = inicioPrimeraVueltaMs(ronda, nowMs);
  const freqMs = frecuenciaRondaMs(ronda);
  if (inicio == null || freqMs == null) return null;
  if (nowMs < inicio) return inicio;
  const n = Math.floor((nowMs - inicio) / freqMs);
  return inicio + (n + 1) * freqMs;
}

/** Gracia ±5 min alrededor del horario programado («por iniciar»). */
export const GRACIA_INICIO_RONDA_MS = 5 * 60_000;

export type AlertaDemoraRonda = {
  tipo: 'TRAMO' | 'VUELTA';
  puntoDesdeId?: string;
  puntoDesdeNombre?: string;
  puntoHastaId?: string;
  puntoHastaNombre?: string;
  mensaje: string;
  umbralMin: number;
  demoraMin: number;
};

/**
 * Ventana de marcas para el stepper en vivo.
 * Prioridad: sesión ACTIVA → slot de frecuencia actual → rolling por frecuencia/umbral.
 */
export function rangoMarcasCircuitoVivo(input: {
  ronda: ObjetivoRonda;
  nowMs: number;
  /** Inicio de sesión ACTIVA (App/WA); si hay, el circuito refleja esa vuelta. */
  sesionStartedAtMs?: number | null;
}): { desdeMs: number; hastaMs: number } {
  const sesionMs = Number(input.sesionStartedAtMs);
  if (Number.isFinite(sesionMs) && sesionMs > 0) {
    return { desdeMs: sesionMs, hastaMs: input.nowMs + 1 };
  }
  const reps = resumenRepeticionesRonda({
    ronda: input.ronda,
    marcas: [],
    nowMs: input.nowMs,
  });
  if (reps.slotActual) {
    return {
      desdeMs: reps.slotActual.startMs,
      hastaMs: Math.min(reps.slotActual.endMs, input.nowMs + 1),
    };
  }
  const tiempos = resumenTiemposRonda(input.ronda);
  const freqMs = frecuenciaRondaMs(input.ronda);
  const ventanaMs =
    freqMs != null && freqMs > 0
      ? freqMs
      : tiempos.umbralAlertaVueltaMinutos * 60_000;
  return {
    desdeMs: input.nowMs - Math.max(ventanaMs, 60_000),
    hastaMs: input.nowMs + 1,
  };
}

export type AgendaRondaTablero = {
  /** Horario vigente venció (pasada la gracia) y la vuelta no se hizo / no arrancó. */
  demora: AlertaDemoraRonda | null;
  /** Estamos en ±5 min del horario y todavía no hay marcas de esta vuelta. */
  porIniciar: boolean;
};

function fmtHoraAgendaAr(ms: number | null | undefined): string | null {
  if (ms == null) return null;
  return new Date(ms).toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'America/Argentina/Buenos_Aires',
  });
}

/**
 * Agenda del tablero: DEMORA solo si el horario llegó (+gracia) y no se realizó.
 * Si la vuelta actual/última esperada está OK → sin demora (aunque haya huecos viejos).
 */
export function clasificarAgendaRonda(input: {
  ronda: ObjetivoRonda | null | undefined;
  marcas: readonly MarcaRondaLite[];
  nowMs: number;
}): AgendaRondaTablero {
  const ronda = input.ronda;
  if (!ronda || ronda.activo === false) {
    return { demora: null, porIniciar: false };
  }
  const freqMin =
    ronda.frecuenciaMinutos != null && Number(ronda.frecuenciaMinutos) > 0
      ? Number(ronda.frecuenciaMinutos)
      : null;
  if (freqMin == null) {
    return { demora: null, porIniciar: false };
  }

  const reps = resumenRepeticionesRonda({
    ronda,
    marcas: input.marcas,
    nowMs: input.nowMs,
  });
  const inicio = reps.inicioMs;
  const slot = reps.slotActual;
  const gracia = GRACIA_INICIO_RONDA_MS;

  const hechosEnRango = (startMs: number, endMs: number): number => {
    const activos = puntosActivos(ronda);
    const hechos = new Set<string>();
    for (const m of marcasEnVentanaSlot(ronda, input.marcas, startMs, endMs)) {
      const id = String(m.puntoRondaId || '').trim();
      if (activos.some((p) => p.id === id)) hechos.add(id);
    }
    return hechos.size;
  };

  // Antes de la primera del día.
  if (inicio != null && input.nowMs < inicio) {
    const porIniciar = input.nowMs >= inicio - gracia;
    return { demora: null, porIniciar };
  }

  if (slot) {
    const hechos = hechosEnRango(slot.startMs, Math.min(slot.endMs, input.nowMs + 1));
    const completa = slotCompletoConMarcas(
      ronda,
      marcasEnVentanaSlot(ronda, input.marcas, slot.startMs, slot.endMs),
    );
    if (completa) {
      // Vuelta OK: avisar «por iniciar» recién ±5 min de la próxima.
      const prox = reps.proximaMs;
      const porIniciarProx =
        prox != null
        && input.nowMs >= prox - gracia
        && input.nowMs <= prox + gracia;
      return { demora: null, porIniciar: porIniciarProx };
    }
    if (hechos > 0) {
      // En curso: la demora de tramo la resuelve evaluarDemoraRonda.
      return { demora: null, porIniciar: false };
    }
    const enGracia =
      input.nowMs >= slot.startMs - gracia && input.nowMs <= slot.startMs + gracia;
    if (enGracia) {
      return { demora: null, porIniciar: true };
    }
    if (input.nowMs > slot.startMs + gracia) {
      const hora = fmtHoraAgendaAr(slot.startMs) || reps.horaInicio || '';
      return {
        porIniciar: false,
        demora: {
          tipo: 'VUELTA',
          mensaje: `Ronda de las ${hora} no realizada (gracia ±5 min vencida)`,
          umbralMin: freqMin,
          demoraMin: Math.max(
            1,
            Math.floor((input.nowMs - slot.startMs - gracia) / 60_000),
          ),
        },
      };
    }
  }

  // Slot cerrado reciente incompleto (acabamos de cruzar el fin del slot).
  const ultimoCerrado = [...(reps.slots || [])].filter((s) => s.cerrado).pop();
  if (ultimoCerrado && !ultimoCerrado.completa) {
    const hora = fmtHoraAgendaAr(ultimoCerrado.startMs) || reps.horaInicio || '';
    return {
      porIniciar: false,
      demora: {
        tipo: 'VUELTA',
        mensaje: `Ronda de las ${hora} no realizada`,
        umbralMin: freqMin,
        demoraMin: Math.max(
          1,
          Math.floor((input.nowMs - ultimoCerrado.endMs) / 60_000),
        ),
      },
    };
  }

  return { demora: null, porIniciar: false };
}

function marcasEnVentanaSlot(
  ronda: ObjetivoRonda,
  marcas: readonly MarcaRondaLite[],
  startMs: number,
  endMs: number,
): MarcaRondaLite[] {
  return marcas.filter((m) => {
    if (m.objectiveId !== ronda.objectiveId) return false;
    if (m.rondaId && ronda.id && m.rondaId !== ronda.id) return false;
    if (!m.puntoRondaId) return false;
    if (m.createdAtMs < startMs || m.createdAtMs >= endMs) return false;
    return true;
  });
}

function slotCompletoConMarcas(
  ronda: ObjetivoRonda,
  marcasSlot: readonly MarcaRondaLite[],
): boolean {
  const activos = puntosActivos(ronda);
  if (!activos.length) return false;
  const hechos = new Set<string>();
  for (const m of marcasSlot) {
    const id = String(m.puntoRondaId || '').trim();
    if (activos.some((p) => p.id === id)) hechos.add(id);
  }
  return hechos.size >= activos.length;
}

/**
 * Grilla de repeticiones del día: 08:00, 09:00, … hasta now.
 * Un slot cerrado incompleto = ronda no realizada.
 */
export function resumenRepeticionesRonda(input: {
  ronda: ObjetivoRonda | null | undefined;
  marcas: readonly MarcaRondaLite[];
  nowMs: number;
}): ResumenRepeticionesRonda {
  const ronda = input.ronda;
  const freqMin =
    ronda?.frecuenciaMinutos != null && Number(ronda.frecuenciaMinutos) > 0
      ? Number(ronda.frecuenciaMinutos)
      : null;
  const horaInicio = ronda?.horaInicio ? String(ronda.horaInicio) : freqMin != null ? '00:00' : null;
  const vacio: ResumenRepeticionesRonda = {
    frecuenciaMinutos: freqMin,
    horaInicio,
    inicioMs: null,
    proximaMs: null,
    esperadas: 0,
    hechas: 0,
    noRealizadas: 0,
    slots: [],
    slotActual: null,
  };
  if (!ronda || freqMin == null) return vacio;

  const inicio = inicioPrimeraVueltaMs(ronda, input.nowMs);
  const freqMs = frecuenciaRondaMs(ronda);
  if (inicio == null || freqMs == null) return vacio;

  const proximaMs = proximaVueltaMs(ronda, input.nowMs);
  const slots: SlotVueltaRonda[] = [];
  if (input.nowMs < inicio) {
    return {
      ...vacio,
      frecuenciaMinutos: freqMin,
      horaInicio,
      inicioMs: inicio,
      proximaMs,
    };
  }

  // Incluye el slot actual (aún abierto) y todos los cerrados previos.
  const maxSlots = Math.min(48, Math.floor((input.nowMs - inicio) / freqMs) + 1);
  for (let i = 0; i < maxSlots; i++) {
    const startMs = inicio + i * freqMs;
    const endMs = startMs + freqMs;
    const cerrado = endMs <= input.nowMs;
    const marcasSlot = marcasEnVentanaSlot(ronda, input.marcas, startMs, endMs);
    slots.push({
      index: i,
      startMs,
      endMs,
      cerrado,
      completa: slotCompletoConMarcas(ronda, marcasSlot),
    });
  }

  const cerrados = slots.filter((s) => s.cerrado);
  const esperadas = cerrados.length;
  const hechas = cerrados.filter((s) => s.completa).length;
  const noRealizadas = Math.max(0, esperadas - hechas);
  const slotActual = slots.find((s) => !s.cerrado) || null;

  return {
    frecuenciaMinutos: freqMin,
    horaInicio,
    inicioMs: inicio,
    proximaMs,
    esperadas,
    hechas,
    noRealizadas,
    slots,
    slotActual,
  };
}

/** Cuántas vueltas ya debieron cerrarse (slots terminados desde horaInicio). */
export function contarVueltasEsperadas(
  ronda: Pick<ObjetivoRonda, 'frecuenciaMinutos' | 'horaInicio'> | null | undefined,
  nowMs: number,
): number {
  const inicio = inicioPrimeraVueltaMs(ronda, nowMs);
  const freqMs = frecuenciaRondaMs(ronda);
  if (inicio == null || freqMs == null || nowMs <= inicio) return 0;
  return Math.floor((nowMs - inicio) / freqMs);
}

/** Vueltas cerradas completas hoy (por slot horaInicio + frecuencia). */
export function contarVueltasCompletas(
  ronda: ObjetivoRonda | null | undefined,
  marcas: readonly MarcaRondaLite[],
  nowMs: number,
): number {
  if (!ronda) return 0;
  return resumenRepeticionesRonda({ ronda, marcas, nowMs }).hechas;
}

/** Rondas no realizadas = slots cerrados sin circuito completo. */
export function contarVueltasNoRealizadas(
  ronda: ObjetivoRonda | null | undefined,
  marcas: readonly MarcaRondaLite[],
  nowMs: number,
): number {
  if (!ronda) return 0;
  return resumenRepeticionesRonda({ ronda, marcas, nowMs }).noRealizadas;
}

export function normalizarDiasSemana(raw: unknown): DiaSemanaRonda[] {
  if (!Array.isArray(raw)) return [];
  const out: DiaSemanaRonda[] = [];
  for (const v of raw) {
    const n = Number(v);
    if (n >= 1 && n <= 7 && !out.includes(n as DiaSemanaRonda)) out.push(n as DiaSemanaRonda);
  }
  return out.sort((a, b) => a - b);
}

export function normalizarBandas(raw: unknown): BandaRonda[] {
  const allowed = new Set(BANDAS_RONDA.map((b) => b.id));
  if (!Array.isArray(raw)) return [];
  const out: BandaRonda[] = [];
  for (const v of raw) {
    const id = String(v || '').trim().toUpperCase() as BandaRonda;
    if (allowed.has(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

export function etiquetaDiasRonda(dias: DiaSemanaRonda[] | null | undefined): string {
  const list = normalizarDiasSemana(dias || []);
  if (!list.length) return 'Todos los días';
  if (list.length === 7) return 'Todos los días';
  return list
    .map((d) => DIAS_SEMANA_RONDA.find((x) => x.id === d)?.corto || String(d))
    .join('·');
}

export function etiquetaBandasRonda(bandas: BandaRonda[] | null | undefined): string {
  const list = normalizarBandas(bandas || []);
  if (!list.length) return 'Todas las bandas';
  return list.join(' · ');
}

/** Minutos caminando entre dos coords (ceil, mín. 1 si hay distancia). */
export function minutosCaminandoEntre(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
  velocidadKmh = VELOCIDAD_CAMINATA_KMH,
): { minutos: number; metros: number } {
  const metros = distanciaMetros(a.lat, a.lng, b.lat, b.lng);
  const kmh = velocidadKmh > 0 ? velocidadKmh : VELOCIDAD_CAMINATA_KMH;
  const minutos = metros <= 0 ? 0 : Math.max(1, Math.ceil((metros / 1000 / kmh) * 60));
  return { minutos, metros: Math.round(metros) };
}

function coordsPunto(p: Pick<PuntoRonda, 'lat' | 'lng'>): { lat: number; lng: number } | null {
  const lat = Number(p.lat);
  const lng = Number(p.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}

/**
 * Arma tramos del circuito (incluye cierre último→primero) y la duración total.
 * Prioridad del tramo: minutosHastaSiguiente manual → estimación GPS → default.
 */
export function resumenTiemposRonda(
  ronda: Pick<
    ObjetivoRonda,
    'puntos' | 'margenAlertaMinutos' | 'duracionEstimadaMinutos' | 'medioDesplazamiento'
  > | null | undefined,
): ResumenTiemposRonda {
  const activos = puntosActivos(ronda);
  const velocidadKmh = velocidadKmhMedio(ronda?.medioDesplazamiento);
  const margen =
    ronda?.margenAlertaMinutos != null && Number(ronda.margenAlertaMinutos) >= 0
      ? Number(ronda.margenAlertaMinutos)
      : MARGEN_ALERTA_DEFAULT_MIN;

  if (activos.length === 0) {
    return {
      tramos: [],
      minutosEnPuntos: 0,
      minutosDesplazamiento: 0,
      duracionEstimadaMinutos: 0,
      umbralAlertaVueltaMinutos: margen,
    };
  }

  const tramos: TramoRonda[] = [];
  let minutosEnPuntos = 0;
  let minutosDesplazamiento = 0;

  for (let i = 0; i < activos.length; i++) {
    const desde = activos[i];
    const hasta = activos[(i + 1) % activos.length];
    const enPunto =
      desde.minutosEnPunto != null && Number.isFinite(Number(desde.minutosEnPunto))
        ? Math.max(0, Math.round(Number(desde.minutosEnPunto)))
        : MINUTOS_EN_PUNTO_DEFAULT;
    minutosEnPuntos += enPunto;

    // Con un solo punto no hay tramo de circuito (solo permanencia).
    if (activos.length === 1) continue;

    let minutos: number;
    let metros: number | null = null;
    let fuente: TramoRonda['fuente'];

    if (
      desde.minutosHastaSiguiente != null
      && Number.isFinite(Number(desde.minutosHastaSiguiente))
      && Number(desde.minutosHastaSiguiente) >= 0
    ) {
      minutos = Math.round(Number(desde.minutosHastaSiguiente));
      fuente = 'manual';
      const a = coordsPunto(desde);
      const b = coordsPunto(hasta);
      if (a && b) metros = Math.round(distanciaMetros(a.lat, a.lng, b.lat, b.lng));
    } else {
      const a = coordsPunto(desde);
      const b = coordsPunto(hasta);
      if (a && b) {
        const est = minutosCaminandoEntre(a, b, velocidadKmh);
        minutos = est.minutos;
        metros = est.metros;
        fuente = 'gps_estimado';
      } else {
        minutos = MINUTOS_TRAMO_DEFAULT;
        fuente = 'default';
      }
    }

    minutosDesplazamiento += minutos;
    tramos.push({
      desdePuntoId: desde.id,
      desdeNombre: desde.nombre,
      hastaPuntoId: hasta.id,
      hastaNombre: hasta.nombre,
      minutos,
      metros,
      fuente,
    });
  }

  const calculada = minutosEnPuntos + minutosDesplazamiento;
  const override =
    ronda?.duracionEstimadaMinutos != null
    && Number.isFinite(Number(ronda.duracionEstimadaMinutos))
    && Number(ronda.duracionEstimadaMinutos) > 0
      ? Math.round(Number(ronda.duracionEstimadaMinutos))
      : null;
  const duracionEstimadaMinutos = override ?? calculada;

  return {
    tramos,
    minutosEnPuntos,
    minutosDesplazamiento,
    duracionEstimadaMinutos,
    umbralAlertaVueltaMinutos: duracionEstimadaMinutos + margen,
  };
}

/** Sugiere minutosHastaSiguiente por GPS (no pisa valores manuales si keepManual). */
export function sugerirTiemposDesdeGps(
  puntos: PuntoRonda[],
  opts?: { keepManual?: boolean; velocidadKmh?: number; medio?: MedioDesplazamientoRonda | null },
): PuntoRonda[] {
  const keepManual = opts?.keepManual !== false;
  const velocidadKmh = opts?.velocidadKmh ?? velocidadKmhMedio(opts?.medio);
  const activos = puntosActivos({ puntos });
  if (activos.length < 2) return puntos.map((p) => ({ ...p }));

  const sugeridos = new Map<string, number>();
  for (let i = 0; i < activos.length; i++) {
    const desde = activos[i];
    const hasta = activos[(i + 1) % activos.length];
    if (
      keepManual
      && desde.minutosHastaSiguiente != null
      && Number.isFinite(Number(desde.minutosHastaSiguiente))
    ) {
      continue;
    }
    const a = coordsPunto(desde);
    const b = coordsPunto(hasta);
    if (!a || !b) continue;
    sugeridos.set(desde.id, minutosCaminandoEntre(a, b, velocidadKmh).minutos);
  }

  return puntos.map((p) => {
    if (!sugeridos.has(p.id)) return { ...p };
    return { ...p, minutosHastaSiguiente: sugeridos.get(p.id)! };
  });
}

/**
 * Umbral (min) para alertar demora saliendo de un punto hacia el siguiente.
 * Usa el tramo calculado + margen de la ronda.
 */
export function umbralAlertaTramoMin(
  ronda: Pick<ObjetivoRonda, 'puntos' | 'margenAlertaMinutos'> | null | undefined,
  puntoId: string,
): number | null {
  const tiempos = resumenTiemposRonda(ronda);
  const tramo = tiempos.tramos.find((t) => t.desdePuntoId === puntoId);
  if (!tramo) return null;
  const margen =
    ronda?.margenAlertaMinutos != null && Number(ronda.margenAlertaMinutos) >= 0
      ? Number(ronda.margenAlertaMinutos)
      : MARGEN_ALERTA_DEFAULT_MIN;
  return tramo.minutos + margen;
}

/**
 * Detecta demora del horario vigente (no acumula huecos viejos) o demora de tramo.
 */
export function evaluarDemoraRonda(input: {
  ronda: ObjetivoRonda | null | undefined;
  marcas: readonly MarcaRondaLite[];
  nowMs: number;
}): AlertaDemoraRonda | null {
  const ronda = input.ronda;
  if (!ronda || ronda.activo === false) return null;
  const activos = puntosActivos(ronda);
  if (activos.length < 1) return null;

  const tiempos = resumenTiemposRonda(ronda);
  const freqMin = ronda.frecuenciaMinutos;
  const ventanaMs =
    freqMin != null && Number(freqMin) > 0
      ? Number(freqMin) * 60_000
      : tiempos.umbralAlertaVueltaMinutos * 60_000;
  const reps =
    freqMin != null && Number(freqMin) > 0
      ? resumenRepeticionesRonda({ ronda, marcas: input.marcas, nowMs: input.nowMs })
      : null;

  // Agenda: solo el horario vigente (+gracia). Huecos viejos no disparan DEMORA.
  const agenda = clasificarAgendaRonda({
    ronda,
    marcas: input.marcas,
    nowMs: input.nowMs,
  });
  if (agenda.demora) return agenda.demora;
  if (agenda.porIniciar) return null;

  // Con frecuencia: solo el slot actual. Sin frecuencia: ventana amplia para tramos.
  const desdeMs = reps?.slotActual?.startMs
    ?? (input.nowMs - Math.max(ventanaMs, 2 * 60 * 60_000));
  const hastaMs = reps?.slotActual?.endMs ?? (input.nowMs + 1);

  const ultimaPorPunto = new Map<string, number>();
  let ultimaMarcaMs: number | null = null;
  for (const m of input.marcas) {
    if (m.objectiveId !== ronda.objectiveId) continue;
    if (m.rondaId && ronda.id && m.rondaId !== ronda.id) continue;
    const pid = String(m.puntoRondaId || '').trim();
    if (!pid || m.createdAtMs < desdeMs || m.createdAtMs >= hastaMs) continue;
    if (!activos.some((p) => p.id === pid)) continue;
    const prev = ultimaPorPunto.get(pid) || 0;
    if (m.createdAtMs > prev) ultimaPorPunto.set(pid, m.createdAtMs);
    if (ultimaMarcaMs == null || m.createdAtMs > ultimaMarcaMs) ultimaMarcaMs = m.createdAtMs;
  }

  const hechos = new Set(ultimaPorPunto.keys());
  if (hechos.size >= activos.length) return null;
  if (hechos.size === 0) return null;

  // Demora de tramo: último punto hecho → siguiente pendiente
  let ultimoHechoIdx = -1;
  for (let i = 0; i < activos.length; i++) {
    if (hechos.has(activos[i].id)) ultimoHechoIdx = i;
  }
  if (ultimoHechoIdx >= 0 && ultimoHechoIdx < activos.length - 1) {
    const desde = activos[ultimoHechoIdx];
    const hasta = activos[ultimoHechoIdx + 1];
    if (!hechos.has(hasta.id)) {
      const at = ultimaPorPunto.get(desde.id);
      const umbral = umbralAlertaTramoMin(ronda, desde.id);
      if (at != null && umbral != null) {
        const demoraMin = Math.floor((input.nowMs - at) / 60_000);
        if (demoraMin > umbral) {
          return {
            tipo: 'TRAMO',
            puntoDesdeId: desde.id,
            puntoDesdeNombre: desde.nombre,
            puntoHastaId: hasta.id,
            puntoHastaNombre: hasta.nombre,
            mensaje: `Demora ${desde.nombre} → ${hasta.nombre}: ${demoraMin} min (umbral ${umbral})`,
            umbralMin: umbral,
            demoraMin,
          };
        }
      }
    }
  }

  // Vuelta incompleta fuera de frecuencia / umbral de vuelta
  if (ultimaMarcaMs != null && hechos.size > 0 && hechos.size < activos.length) {
    const umbralVuelta =
      freqMin != null && Number(freqMin) > 0
        ? Number(freqMin)
        : tiempos.umbralAlertaVueltaMinutos;
    const demoraMin = Math.floor((input.nowMs - ultimaMarcaMs) / 60_000);
    if (demoraMin > umbralVuelta) {
      return {
        tipo: 'VUELTA',
        mensaje: `Vuelta incompleta hace ${demoraMin} min (umbral ${umbralVuelta})`,
        umbralMin: umbralVuelta,
        demoraMin,
      };
    }
  }

  return null;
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
  /** Override: radio GPS por medio de la ronda (PIE 2 m / MOTO-AUTO 10 m). */
  radioM?: number | null;
}): ResultadoValidacionMarca {
  const punto = input.punto;
  const modo = punto.modo || 'qr_o_gps';
  let qrOk = false;
  if (input.qrPayload) {
    const payload = extraerPayloadQrRonda(input.qrPayload) || input.qrPayload;
    const parsed = parsePayloadQrPunto(payload);
    qrOk = !!(
      parsed
      && parsed.empresaId === String(input.empresaId || '').trim()
      && parsed.objectiveId === String(input.objectiveId || '').trim()
      && parsed.puntoId === punto.id
      && parsed.qrToken === punto.qrToken
    );
  }

  const radioOverride =
    input.radioM != null && Number(input.radioM) > 0 ? Number(input.radioM) : undefined;
  const geo = puntoEnRadio(punto, input.coords, radioOverride != null ? { radioM: radioOverride } : undefined);
  const gpsOk = !!input.coords && geo.ok === true;
  const distanciaM = geo.distanciaM;
  const radioMsg = radioOverride ?? (punto.radioM || RADIO_PUNTO_DEFAULT_M);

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
        mensaje: `Estás a más de ${radioMsg} m del punto${distanciaM != null ? ` (${distanciaM} m)` : ''}`,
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
