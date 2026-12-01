/** Modo de prueba de un punto de control. */
export type ModoPuntoRonda = 'qr' | 'gps' | 'qr_o_gps' | 'qr_y_gps';

/** Canal por el que el guardia marcó el punto. */
export type CanalMarcaRonda = 'APP' | 'WA' | 'LIBRO';

export type ValidacionMarcaRonda =
  | 'OK'
  | 'FUERA_RADIO'
  | 'SOLO_QR'
  | 'SOLO_GPS'
  | 'SIN_GPS'
  | 'QR_INVALIDO';

export interface PuntoRonda {
  id: string;
  nombre: string;
  orden: number;
  activo: boolean;
  modo: ModoPuntoRonda;
  lat?: number | null;
  lng?: number | null;
  radioM: number;
  /** Secreto impreso en el QR; no es el id del documento. */
  qrToken: string;
}

export interface ObjetivoRonda {
  id?: string;
  empresaId: string;
  clientId: string;
  clientName: string;
  objectiveId: string;
  objectiveName: string;
  nombre: string;
  activo: boolean;
  /** null = una vuelta completa por turno. */
  frecuenciaMinutos: number | null;
  puntos: PuntoRonda[];
  creadoPorUid?: string;
  creadoPorNombre?: string;
  actualizadoPorUid?: string;
  actualizadoPorNombre?: string;
}

export type EstadoCumplimientoRonda =
  | 'SIN_RONDA'
  | 'SIN_PUNTOS'
  | 'PENDIENTE'
  | 'EN_CURSO'
  | 'AL_DIA'
  | 'INCOMPLETA'
  | 'ATRASADA';

export interface MarcaRondaLite {
  puntoRondaId?: string;
  rondaId?: string;
  objectiveId: string;
  createdAtMs: number;
  validacion?: ValidacionMarcaRonda | string;
}

export interface ResumenCumplimientoRonda {
  estado: EstadoCumplimientoRonda;
  puntosActivos: number;
  puntosHechos: number;
  faltan: string[];
  ultimaMarcaMs: number | null;
  ventanaMs: number | null;
}
