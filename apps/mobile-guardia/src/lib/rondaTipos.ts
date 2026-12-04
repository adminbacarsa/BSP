/** Tipos mínimos de circuito para la app (espejo liviano de web2/rondasTypes). */

export type ModoPuntoRondaApp = 'qr' | 'gps' | 'qr_o_gps' | 'qr_y_gps' | string;

export type MedioDesplazamientoRondaApp = 'PIE' | 'MOTO' | 'AUTO' | string;

export type PuntoRondaApp = {
  id: string;
  nombre: string;
  orden: number;
  activo: boolean;
  modo: ModoPuntoRondaApp;
  lat: number | null;
  lng: number | null;
};

export type ObjetivoRondaApp = {
  id: string;
  empresaId: string;
  objectiveId: string;
  objectiveName: string;
  clientName?: string;
  nombre: string;
  activo: boolean;
  frecuenciaMinutos: number | null;
  horaInicio?: string | null;
  medioDesplazamiento?: MedioDesplazamientoRondaApp | null;
  puntos: PuntoRondaApp[];
};

export function puntosActivosApp(ronda: ObjetivoRondaApp | null | undefined): PuntoRondaApp[] {
  if (!ronda?.puntos?.length) return [];
  return [...ronda.puntos]
    .filter((p) => p.activo !== false && String(p.id || '').trim())
    .sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0));
}

/** Haversine en metros (misma fórmula que web2/functions). */
export function distanciaMetrosApp(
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
    Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function distanciaAlPuntoApp(
  punto: Pick<PuntoRondaApp, 'lat' | 'lng'>,
  coords: { lat: number; lng: number } | null | undefined,
): number | null {
  const lat = Number(punto.lat);
  const lng = Number(punto.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  if (!coords || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) return null;
  return Math.round(distanciaMetrosApp(coords.lat, coords.lng, lat, lng));
}

export function formatearDistanciaApp(metros: number | null | undefined): string {
  if (metros == null || !Number.isFinite(metros)) return '—';
  if (metros < 1000) return `${metros} m`;
  return `${(metros / 1000).toFixed(1)} km`;
}

/** Rumbo geodésico desde A hacia B (0 = norte, 90 = este). */
export function bearingGradosApp(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const Δλ = toRad(lng2 - lng1);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return ((toDeg(Math.atan2(y, x)) % 360) + 360) % 360;
}

/**
 * Ángulo relativo para rotar una flecha “hacia arriba = frente del teléfono”.
 * Null si falta rumbo del dispositivo.
 */
export function anguloFlechaAlPuntoApp(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  headingDeg: number | null | undefined,
): number | null {
  if (headingDeg == null || !Number.isFinite(headingDeg)) return null;
  const bearing = bearingGradosApp(from.lat, from.lng, to.lat, to.lng);
  return ((bearing - headingDeg) % 360 + 360) % 360;
}

/**
 * Suaviza distancia GPS (EMA) y descarta saltos raros / baja precisión.
 * Devuelve metros redondeados o null si aún no hay muestra válida.
 */
export function suavizarDistanciaGpsApp(input: {
  rawM: number;
  prevM: number | null;
  accuracyM?: number | null;
}): number | null {
  const raw = Number(input.rawM);
  if (!Number.isFinite(raw) || raw < 0) return input.prevM;
  const acc = input.accuracyM != null ? Number(input.accuracyM) : null;
  // Lectura muy imprecisa: no pisar un valor bueno previo.
  if (acc != null && Number.isFinite(acc) && acc > 35 && input.prevM != null) {
    return input.prevM;
  }
  if (input.prevM == null) return Math.round(raw);
  // Salto brusco (>25 m) con precisión peor que el salto → ignorar.
  const delta = Math.abs(raw - input.prevM);
  if (delta > 25 && (acc == null || acc > delta * 0.6)) {
    return input.prevM;
  }
  const alpha = 0.4;
  return Math.round(alpha * raw + (1 - alpha) * input.prevM);
}

function parseHoraHhMmApp(raw: string | null | undefined): { h: number; m: number } {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return { h: 0, m: 0 };
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h > 23 || min > 59) return { h: 0, m: 0 };
  return { h, m: min };
}

/** Inicio de la 1ª vuelta del día AR (UTC-3 fijo), espejo liviano de web2. */
export function inicioPrimeraVueltaMsApp(
  ronda: Pick<ObjetivoRondaApp, 'frecuenciaMinutos' | 'horaInicio'> | null | undefined,
  nowMs: number,
): number | null {
  const freq = Number(ronda?.frecuenciaMinutos);
  if (!(freq > 0)) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const y = Number(parts.find((p) => p.type === 'year')?.value);
  const mo = Number(parts.find((p) => p.type === 'month')?.value);
  const d = Number(parts.find((p) => p.type === 'day')?.value);
  if (!Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(d)) return null;
  const hhmm = parseHoraHhMmApp(ronda?.horaInicio || '00:00');
  return Date.UTC(y, mo - 1, d, hhmm.h + 3, hhmm.m, 0, 0);
}

/**
 * Ms hasta que toque la próxima ronda.
 * 0 = ahora (slot actual sin completar). null = sin frecuencia.
 */
export function msHastaProximaRondaApp(input: {
  ronda: Pick<ObjetivoRondaApp, 'frecuenciaMinutos' | 'horaInicio'> | null | undefined;
  nowMs: number;
  lastCompletaMs?: number | null;
}): number | null {
  const freqMin = Number(input.ronda?.frecuenciaMinutos);
  if (!(freqMin > 0)) return null;
  const freqMs = freqMin * 60_000;
  const inicio = inicioPrimeraVueltaMsApp(input.ronda, input.nowMs);
  if (inicio == null) return null;
  if (input.nowMs < inicio) return inicio - input.nowMs;

  const n = Math.floor((input.nowMs - inicio) / freqMs);
  const slotStart = inicio + n * freqMs;
  const slotEnd = slotStart + freqMs;
  const last = input.lastCompletaMs != null ? Number(input.lastCompletaMs) : null;
  const hechaEnSlot =
    last != null && Number.isFinite(last) && last >= slotStart && last < slotEnd;

  if (hechaEnSlot) return Math.max(0, slotEnd - input.nowMs);
  return 0;
}

/** "ahora" | "en 12 min" | "en 1 h 5 min" */
export function formatearFaltaRondaApp(ms: number | null | undefined): string | null {
  if (ms == null || !Number.isFinite(ms)) return null;
  if (ms <= 30_000) return 'ahora';
  const totalMin = Math.max(1, Math.round(ms / 60_000));
  if (totalMin < 60) return `en ${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (m === 0) return `en ${h} h`;
  return `en ${h} h ${m} min`;
}

export function cleanPuntoRondaApp(raw: Record<string, unknown>, idx: number): PuntoRondaApp {
  const latN = Number(raw.lat);
  const lngN = Number(raw.lng);
  const latOk = Number.isFinite(latN) && !(latN === 0 && Number(raw.lng) === 0);
  const lngOk = Number.isFinite(lngN) && !(Number(raw.lat) === 0 && lngN === 0);
  return {
    id: String(raw.id || '').trim(),
    nombre: String(raw.nombre || '').trim() || `Punto ${idx + 1}`,
    orden: Number(raw.orden) || idx + 1,
    activo: raw.activo !== false,
    modo: String(raw.modo || 'qr_o_gps'),
    lat: latOk ? latN : null,
    lng: lngOk ? lngN : null,
  };
}

/** Texto del botón en Hoy: nombre + faltante a la próxima. */
export function etiquetaBotonRondasHoy(
  rondas: Array<
    Pick<ObjetivoRondaApp, 'id' | 'nombre' | 'frecuenciaMinutos' | 'horaInicio'>
  >,
  opts?: {
    nowMs?: number;
    lastCompletaMsByRondaId?: Record<string, number | null | undefined>;
  },
): string {
  if (!rondas.length) return 'Rondas';
  const nowMs = opts?.nowMs ?? Date.now();
  const map = opts?.lastCompletaMsByRondaId || {};

  if (rondas.length === 1) {
    const r = rondas[0];
    const nombre = String(r?.nombre || '').trim() || 'Rondas';
    const falta = formatearFaltaRondaApp(
      msHastaProximaRondaApp({
        ronda: r,
        nowMs,
        lastCompletaMs: map[String(r.id || '')] ?? null,
      }),
    );
    return falta ? `${nombre} · ${falta}` : nombre;
  }

  let mejorMs: number | null = null;
  for (const r of rondas) {
    const ms = msHastaProximaRondaApp({
      ronda: r,
      nowMs,
      lastCompletaMs: map[String(r.id || '')] ?? null,
    });
    if (ms == null) continue;
    if (mejorMs == null || ms < mejorMs) mejorMs = ms;
  }
  const falta = formatearFaltaRondaApp(mejorMs);
  return falta ? `Rondas · ${rondas.length} · ${falta}` : `Rondas · ${rondas.length}`;
}

/** Ronda solo si el turno está fichado presente en el objetivo. */
export function turnoPresenteParaRonda(shift: {
  isPresent?: boolean | null;
  status?: string | null;
  isFranco?: boolean | null;
} | null | undefined): boolean {
  if (!shift || shift.isFranco === true) return false;
  if (shift.isPresent === true) return true;
  return String(shift.status || '').toUpperCase() === 'PRESENT';
}

export function cleanObjetivoRondaApp(
  id: string,
  data: Record<string, unknown>,
): ObjetivoRondaApp {
  const puntosRaw = Array.isArray(data.puntos) ? data.puntos : [];
  const medioRaw = String(data.medioDesplazamiento || '').trim().toUpperCase();
  const medioDesplazamiento =
    medioRaw === 'MOTO' || medioRaw === 'AUTO' || medioRaw === 'PIE' ? medioRaw : undefined;
  const horaInicioRaw = String(data.horaInicio || '').trim();
  return {
    id,
    empresaId: String(data.empresaId || '').trim(),
    objectiveId: String(data.objectiveId || '').trim(),
    objectiveName: String(data.objectiveName || '').trim(),
    clientName: String(data.clientName || '').trim() || undefined,
    nombre: String(data.nombre || 'Ronda').trim() || 'Ronda',
    activo: data.activo !== false,
    frecuenciaMinutos:
      data.frecuenciaMinutos == null || Number(data.frecuenciaMinutos) <= 0
        ? null
        : Number(data.frecuenciaMinutos),
    ...(horaInicioRaw ? { horaInicio: horaInicioRaw } : {}),
    ...(medioDesplazamiento ? { medioDesplazamiento } : {}),
    puntos: puntosRaw.map((p, i) =>
      cleanPuntoRondaApp((p && typeof p === 'object' ? p : {}) as Record<string, unknown>, i),
    ),
  };
}
