/** Modo de prueba de un punto de control. */
export type ModoPuntoRonda = 'qr' | 'gps' | 'qr_o_gps' | 'qr_y_gps';

/** Canal por el que el guardia marcó el punto. */
export type CanalMarcaRonda = 'APP' | 'WA' | 'LIBRO' | 'WEB';

export type ValidacionMarcaRonda =
  | 'OK'
  | 'FUERA_RADIO'
  | 'SOLO_QR'
  | 'SOLO_GPS'
  | 'SIN_GPS'
  | 'QR_INVALIDO';

/** Día ISO: 1=lunes … 7=domingo. Vacío en agenda = todos. */
export type DiaSemanaRonda = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Cómo se recorre el circuito (define velocidad de estimación entre puntos). */
export type MedioDesplazamientoRonda = 'PIE' | 'MOTO' | 'AUTO';

/** @deprecated Preferir medioDesplazamiento. Bandas CCT legacy. */
export type BandaRonda = 'M' | 'T' | 'N' | 'D12' | 'N12' | 'RET';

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
  /**
   * Minutos estimados desde este punto hasta el siguiente del circuito
   * (el último cierra hacia el primero). Sirve para alertar demoras.
   */
  minutosHastaSiguiente?: number | null;
  /** Minutos esperados de permanencia / control en el punto. */
  minutosEnPunto?: number | null;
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
  /**
   * Cada cuántos minutos debe completarse una vuelta.
   * null = una vuelta completa por turno (sin reloj de frecuencia).
   */
  frecuenciaMinutos: number | null;
  /**
   * Hora de inicio de la primera vuelta del turno (HH:mm, Argentina).
   * null = desde el inicio del turno / cuando el guardia arranca.
   */
  horaInicio?: string | null;
  /** Días en que corre (1=lun…7=dom). Vacío = todos los días. */
  diasSemana?: DiaSemanaRonda[];
  /** En qué se hace la ronda: a pie, moto o auto. */
  medioDesplazamiento?: MedioDesplazamientoRonda | null;
  /** @deprecated Usar medioDesplazamiento. */
  bandasAplicables?: BandaRonda[];
  /**
   * Holgura extra (min) sobre el tramo entre puntos antes de alertar demora.
   * Default lógico en motor: 5.
   */
  margenAlertaMinutos?: number | null;
  /**
   * Duración total estimada de una vuelta (suma permanencias + tramos).
   * Se recalcula al guardar; también se puede fijar a mano.
   */
  duracionEstimadaMinutos?: number | null;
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
  empleadoNombre?: string;
}

export interface ResumenCumplimientoRonda {
  estado: EstadoCumplimientoRonda;
  puntosActivos: number;
  puntosHechos: number;
  faltan: string[];
  ultimaMarcaMs: number | null;
  ventanaMs: number | null;
  /** Vueltas de frecuencia (horaInicio + cada N min) que ya debieron cerrarse. */
  vueltasEsperadas?: number;
  /** Vueltas cerradas completas hoy. */
  vueltasHechas?: number;
  /** Esperadas − hechas (rondas no realizadas). */
  vueltasNoRealizadas?: number;
  /** Inicio de la próxima repetición (ms). */
  proximaVueltaMs?: number | null;
}

/** Un slot de repetición: [start, end) según horaInicio + frecuencia. */
export interface SlotVueltaRonda {
  index: number;
  startMs: number;
  endMs: number;
  /** true si endMs <= now (ya debió completarse). */
  cerrado: boolean;
  completa: boolean;
}

export interface ResumenRepeticionesRonda {
  frecuenciaMinutos: number | null;
  horaInicio: string | null;
  inicioMs: number | null;
  proximaMs: number | null;
  /** Slots cerrados que debieron hacerse. */
  esperadas: number;
  /** Slots cerrados con todos los puntos marcados. */
  hechas: number;
  /** Rondas no realizadas (esperadas − hechas). */
  noRealizadas: number;
  slots: SlotVueltaRonda[];
  slotActual: SlotVueltaRonda | null;
}

export interface TramoRonda {
  desdePuntoId: string;
  desdeNombre: string;
  hastaPuntoId: string;
  hastaNombre: string;
  minutos: number;
  metros: number | null;
  fuente: 'manual' | 'gps_estimado' | 'default';
}

export interface ResumenTiemposRonda {
  tramos: TramoRonda[];
  minutosEnPuntos: number;
  minutosDesplazamiento: number;
  duracionEstimadaMinutos: number;
  /** Ventana sugerida para alerta de vuelta (duración + margen). */
  umbralAlertaVueltaMinutos: number;
}

/** Lite para el tablero: quién está haciendo la ronda ahora. */
export interface SesionActivaTablero {
  id: string;
  rondaId: string;
  objectiveId: string;
  empleadoNombre: string;
  canalInicio?: string;
  startedAtMs: number;
  expiresAtMs: number;
}

/** Historial de sesiones (completa / incompleta) para el log del tablero. */
export interface SesionHistorialTablero {
  id: string;
  rondaId: string;
  rondaNombre: string;
  objectiveId: string;
  empleadoNombre: string;
  employeeId?: string;
  canalInicio?: string;
  estado: EstadoRondaSesion | string;
  startedAtMs: number;
  endedAtMs: number | null;
  puntosHechos: number;
  puntosTotal: number | null;
  closedReason?: string | null;
}

/** Sesión de track GPS/QR en vivo (App o WhatsApp). */
/** COMPLETA = todos los puntos. INCOMPLETA = cerrada sin terminar (manual o timeout). */
export type EstadoRondaSesion =
  | 'ACTIVA'
  | 'COMPLETA'
  | 'INCOMPLETA'
  /** @deprecated Preferir INCOMPLETA (timeout). */
  | 'VENCIDA'
  /** @deprecated Preferir INCOMPLETA (cierre manual). */
  | 'CANCELADA';

export type MotivoCierreRondaSesion = 'MANUAL' | 'TIMEOUT' | 'COMPLETA';

export type CanalRondaSesion = CanalMarcaRonda;

export interface MarcaSesionRonda {
  puntoId: string;
  puntoNombre: string;
  atMs: number;
  canal: CanalMarcaRonda;
  validacion: ValidacionMarcaRonda;
  lat?: number;
  lng?: number;
  distanciaM?: number | null;
  origen?: 'GPS_GEOCERCA' | 'QR' | 'MANUAL';
}

export interface RondaSesion {
  id?: string;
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
  /** Teléfono normalizado (sin +549) para matchear WA. */
  phoneNorm?: string;
  canalInicio: CanalRondaSesion;
  estado: EstadoRondaSesion;
  startedAtMs: number;
  expiresAtMs: number;
  /** Cuando pasó a COMPLETA (todos los puntos). */
  completedAtMs?: number | null;
  /** Cierre de sesión (completa o incompleta). */
  endedAtMs?: number | null;
  closedReason?: MotivoCierreRondaSesion | null;
  lastGpsAtMs?: number | null;
  lastLat?: number | null;
  lastLng?: number | null;
  puntosHechos: string[];
  marcas: MarcaSesionRonda[];
  /** Permanencia dentro del radio antes de auto-marcar (puntoId → ms de entrada). */
  dwellByPunto?: Record<string, number>;
  createdByUid?: string;
}
