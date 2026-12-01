export const PORTAL_CALLABLES = {
  activateDevice: 'activateDevice',
  activateAndSetPassword: 'activateAndSetPassword',
  requestCheckIn: 'requestCheckIn',
  cerrarTurnoPortal: 'cerrarTurnoPortal',
  /** Salida del guardia una vez finalizado el turno (con ubicación). */
  marcarSalidaPortal: 'marcarSalidaPortal',
  reportarAusencia: 'reportarAusencia',
  notificarLlegadaTarde: 'notificarLlegadaTarde',
  responderConvocatoriaCobertura: 'responderConvocatoriaCobertura',
  responderRecordatorioConvocado: 'responderRecordatorioConvocado',
  getSwapCandidates: 'getSwapCandidates',
  getSwapPeople: 'getSwapPeople',
  createSwapRequest: 'createSwapRequest',
  respondSwapRequest: 'respondSwapRequest',
  confirmSwapRequest: 'confirmSwapRequest',
  cancelSwapRequest: 'cancelSwapRequest',
  deleteMyTokens: 'deleteMyTokens',
  sendTestNotification: 'sendTestNotification',
  respondEventoConvocatoria: 'respondEventoConvocatoria',
  noPuedoAsistirEventual: 'noPuedoAsistirEventual',
  /** Eventuales (docs/EVENTUALES-DISENO.md §7). */
  listarTurnosEventual: 'listarTurnosEventual',
  /** Acuse de recibo del contrato (§3.3). Pendiente en el servidor. */
  acusarReciboContrato: 'acusarReciboContrato',
  acusarRetencion: 'acusarRetencion',
  /** Track de ronda GPS/QR (App / Libro / WA). */
  rondaSesionStart: 'rondaSesionStart',
  rondaSesionGpsTick: 'rondaSesionGpsTick',
  rondaSesionQr: 'rondaSesionQr',
  rondaSesionEnd: 'rondaSesionEnd',
} as const;

export type PortalCallableName = (typeof PORTAL_CALLABLES)[keyof typeof PORTAL_CALLABLES];
