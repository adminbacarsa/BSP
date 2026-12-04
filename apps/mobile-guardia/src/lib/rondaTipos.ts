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

/** Texto del botón en Hoy: nombre si hay una; conteo si hay varias. */
export function etiquetaBotonRondasHoy(
  rondas: Array<Pick<ObjetivoRondaApp, 'nombre'>>,
): string {
  if (!rondas.length) return 'Rondas';
  if (rondas.length === 1) {
    const nombre = String(rondas[0]?.nombre || '').trim();
    return nombre || 'Rondas';
  }
  return `Rondas · ${rondas.length}`;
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
    ...(medioDesplazamiento ? { medioDesplazamiento } : {}),
    puntos: puntosRaw.map((p, i) =>
      cleanPuntoRondaApp((p && typeof p === 'object' ? p : {}) as Record<string, unknown>, i),
    ),
  };
}
