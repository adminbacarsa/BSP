/**
 * Copy de WhatsApp para rondas.
 * QR ya no se pega en WA: sticker = URL → endpoint / App con cámara.
 * Sin dependencias de Admin SDK (testeable).
 */

export const WA_RONDA_QR_HINT =
  'Para un punto con QR: escaneá el sticker con la cámara del celular (marca solo, sin cargar celular) o usá la App COSP Guardia → Rondas.';

export function textoPideAyudaRonda(raw: string): boolean {
  const t = String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!t) return false;
  return (
    t === 'ayuda'
    || t === 'help'
    || t === 'ayuda ronda'
    || t === 'ronda ayuda'
    || t === 'help ronda'
    || t === 'ronda help'
    || t === '?'
  );
}

export function textoCancelaRonda(raw: string): boolean {
  const t = String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (!t) return false;
  return (
    t === 'cancelar ronda'
    || t === 'cerrar ronda'
    || t === 'detener ronda'
    || t === 'cancelar la ronda'
    || t === 'fin ronda'
    || t === 'ronda cancelar'
    || t === 'ronda detener'
    || t === 'ronda cerrar'
  );
}

export function msgAyudaRonda(): string {
  return [
    'Ronda por WhatsApp (grupo SP):',
    '1) Marcá Presente en el objetivo (App) y escribí «ronda» (turno con este teléfono + circuito).',
    '2) Compartí ubicación en vivo mientras recorrés.',
    `3) ${WA_RONDA_QR_HINT}`,
    '4) Si quedó trabada (p. ej. la iniciaste en la App): «cancelar ronda» y después «ronda» de nuevo.',
  ].join('\n');
}

export function msgSinTurno(): string {
  return [
    'No encontré un turno asociado a este teléfono, o todavía no marcaste Presente en el objetivo.',
    'Fichá Presente en la App COSP Guardia y después escribí «ronda».',
  ].join(' ');
}

export function msgSinCircuito(objectiveName?: string): string {
  const lugar = String(objectiveName || '').trim();
  const donde = lugar ? ` en «${lugar}»` : '';
  return `Tu objetivo${donde} no tiene circuito de ronda activo. Pedile a operaciones que lo configuren en Rondas.`;
}

export function msgYaActiva(rondaNombre: string, minutosRestantes: number): string {
  const min = Math.max(0, Math.round(minutosRestantes));
  const nombre = String(rondaNombre || 'Ronda').trim() || 'Ronda';
  return [
    `Ya tenés una ronda activa («${nombre}»). Quedan ~${min} min — podés seguir por acá sin reiniciar.`,
    'Compartí ubicación en vivo o escaneá el sticker QR con la cámara del celular.',
    'Si no podés continuar (App trabada): escribí «cancelar ronda» y después «ronda».',
  ].join(' ');
}

export function msgRondaCancelada(rondaNombre?: string): string {
  const nombre = String(rondaNombre || '').trim();
  return nombre
    ? `Listo: cerré la ronda «${nombre}» como incompleta. Escribí «ronda» para iniciar otra.`
    : 'Listo: cerré la ronda activa como incompleta. Escribí «ronda» para iniciar otra.';
}

export function msgRondaIniciada(input: {
  rondaNombre: string;
  objectiveName?: string;
  otrasRondas?: string[];
  minutos?: number;
}): string {
  const nombre = String(input.rondaNombre || 'Ronda').trim() || 'Ronda';
  const min = input.minutos != null && input.minutos > 0 ? Math.round(input.minutos) : 30;
  const lugar = String(input.objectiveName || '').trim();
  const otras = (input.otrasRondas || [])
    .map((n) => String(n || '').trim())
    .filter((n) => n && n !== nombre);

  const lineas = [
    lugar
      ? `Ronda «${nombre}» iniciada en ${lugar} (~${min} min).`
      : `Ronda «${nombre}» iniciada (~${min} min).`,
    'Compartí tu ubicación en vivo (WhatsApp → Ubicación → En tiempo real).',
    WA_RONDA_QR_HINT,
  ];
  if (otras.length) {
    lineas.push(
      `Hay más circuitos (${otras.join(', ')}). Para elegir otro, usá la App COSP Guardia.`,
    );
  }
  return lineas.join(' ');
}

export function msgSinSesion(): string {
  return 'No hay ronda activa. Escribí «ronda» para iniciar, o usá la App COSP Guardia. Si necesitás instrucciones: «ayuda ronda».';
}

export function msgQrIllegibleFoto(): string {
  return [
    'No pude leer un QR de ronda en la foto.',
    'Escaneá el sticker con la cámara del celular (abre el link) o usá la App COSP Guardia.',
  ].join(' ');
}

export function msgSesionVencida(): string {
  return 'La sesión de ronda venció. Escribí «ronda» para iniciar otra.';
}

export function msgPuntoMarcadoGps(input: {
  nombres: string;
  hechos: number;
  total: number;
  completa: boolean;
}): string {
  if (input.completa) {
    return `Circuito completo. Último punto: ${input.nombres}.`;
  }
  return `Punto marcado: ${input.nombres}. Hechos ${input.hechos}/${input.total}.`;
}

export function msgPuntoMarcadoQr(input: {
  puntoNombre: string;
  completa: boolean;
  mensajeError?: string | null;
  ok: boolean;
}): string {
  if (!input.ok) {
    return input.mensajeError || 'No se pudo validar el QR para esta ronda. Escaneá el sticker del punto o usá la App.';
  }
  if (input.completa) {
    return `Circuito completo. Punto: ${input.puntoNombre}.`;
  }
  return `QR ok · ${input.puntoNombre}.`;
}
