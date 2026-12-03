/** Tipos mínimos de circuito para la app (espejo liviano de web2/rondasTypes). */

export type ModoPuntoRondaApp = 'qr' | 'gps' | 'qr_o_gps' | 'qr_y_gps' | string;

export type PuntoRondaApp = {
  id: string;
  nombre: string;
  orden: number;
  activo: boolean;
  modo: ModoPuntoRondaApp;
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
  puntos: PuntoRondaApp[];
};

export function puntosActivosApp(ronda: ObjetivoRondaApp | null | undefined): PuntoRondaApp[] {
  if (!ronda?.puntos?.length) return [];
  return [...ronda.puntos]
    .filter((p) => p.activo !== false && String(p.id || '').trim())
    .sort((a, b) => (Number(a.orden) || 0) - (Number(b.orden) || 0));
}

export function cleanPuntoRondaApp(raw: Record<string, unknown>, idx: number): PuntoRondaApp {
  return {
    id: String(raw.id || '').trim(),
    nombre: String(raw.nombre || '').trim() || `Punto ${idx + 1}`,
    orden: Number(raw.orden) || idx + 1,
    activo: raw.activo !== false,
    modo: String(raw.modo || 'qr_o_gps'),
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
    puntos: puntosRaw.map((p, i) =>
      cleanPuntoRondaApp((p && typeof p === 'object' ? p : {}) as Record<string, unknown>, i),
    ),
  };
}
