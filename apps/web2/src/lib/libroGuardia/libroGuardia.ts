/** Lógica pura del libro de guardia: turno vigente, ventana del libro y quién está adentro. */

export const ETIQUETAS_INCIDENTE = ['INCIDENTE', 'SINIESTRO', 'INTRUSIÓN', 'INTRUSION', 'ROBO_HURTO', 'AUXILIO'] as const;

const CODIGOS_SIN_PUESTO = new Set(['F', 'FF', 'FP', 'V', 'L', 'E', 'A', 'PG', 'ART', 'AA']);

const MARGEN_ANTES_MS = 45 * 60 * 1000;
const MARGEN_DESPUES_MS = 90 * 60 * 1000;
const JORNADA_DEFAULT_MS = 12 * 60 * 60 * 1000;

export type TurnoLibro = {
  id?: string;
  objectiveId?: string;
  startTime?: unknown;
  endTime?: unknown;
  isAbsent?: boolean;
  isFranco?: boolean;
  draft?: boolean;
  code?: string;
  shiftCode?: string;
  status?: string;
};

export type MovimientoLibro = {
  id: string;
  type: string;
  identificador?: string;
  createdAt?: unknown;
  personaNombre?: string;
  text?: string;
  etiqueta?: string;
  gravedad?: string;
  estadoIncidente?: string;
};

export function empresaDelObjetivo(empresaObjetivo?: string, empresaSesion?: string): string {
  return String(empresaObjetivo || empresaSesion || '').trim();
}

export function rutaArchivoLibro(empresaId: string, objectiveId: string, nombre: string): string {
  const empresa = empresaId.trim();
  const objetivo = objectiveId.trim();
  const archivo = nombre.trim();
  if (!empresa || !objetivo || !archivo) throw new Error('Falta empresa, objetivo o nombre de archivo');
  return `libro_guardia/${empresa}/${objetivo}/${archivo}`;
}

export function fechaDe(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  if (typeof val === 'object' && val && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    const d = (val as { toDate: () => Date }).toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  }
  if (typeof val === 'object' && val) {
    const seconds = (val as { seconds?: number; _seconds?: number }).seconds
      ?? (val as { _seconds?: number })._seconds;
    if (typeof seconds === 'number') return new Date(seconds * 1000);
  }
  if (typeof val === 'string' || typeof val === 'number') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function claveAcceso(identificador: string): string {
  return identificador.trim().toUpperCase().replace(/\s+/g, '');
}

export function abreIncidenteLibro(tipo: string, etiqueta: string, gravedad: string): boolean {
  const tag = etiqueta.trim().toUpperCase();
  return tipo === 'sos' || gravedad === 'CRITICA' || (ETIQUETAS_INCIDENTE as readonly string[]).includes(tag);
}

/** SOS, crítica o delito: el centro de control tiene que verlo en Alertas. */
export function alertaCentroControl(tipo: string, etiqueta: string, gravedad: string): boolean {
  const tag = etiqueta.trim().toUpperCase();
  return tipo === 'sos' || gravedad === 'CRITICA' || tag === 'SINIESTRO' || tag === 'INTRUSIÓN' || tag === 'INTRUSION' || tag === 'ROBO_HURTO';
}

export function esTurnoDePuesto(t: TurnoLibro): boolean {
  if (!t.objectiveId) return false;
  if (t.isAbsent || t.isFranco || t.draft) return false;
  const status = String(t.status || '').toUpperCase();
  if (status === 'CANCELLED' || status === 'INACTIVE' || status === 'DELETED') return false;
  const code = String(t.code || t.shiftCode || '').trim().toUpperCase();
  if (CODIGOS_SIN_PUESTO.has(code)) return false;
  return true;
}

function finTurno(t: TurnoLibro, start: Date): Date {
  const end = fechaDe(t.endTime);
  if (!end || end.getTime() <= start.getTime()) return new Date(start.getTime() + JORNADA_DEFAULT_MS);
  return end;
}

export function turnoCubreAhora(t: TurnoLibro, ahora: Date): boolean {
  const start = fechaDe(t.startTime);
  if (!start) return false;
  const end = finTurno(t, start);
  return ahora.getTime() >= start.getTime() - MARGEN_ANTES_MS
    && ahora.getTime() <= end.getTime() + MARGEN_DESPUES_MS;
}

/** El turno que el guardia está haciendo ahora. Si falta menos de 45 min, el que está por empezar. */
export function elegirTurnoActivo<T extends TurnoLibro>(turnos: T[], ahora: Date): T | null {
  const validos = turnos.filter(esTurnoDePuesto);
  const cubren = validos.filter(t => turnoCubreAhora(t, ahora));
  if (cubren.length) {
    return [...cubren].sort((a, b) => (fechaDe(b.startTime)?.getTime() || 0) - (fechaDe(a.startTime)?.getTime() || 0))[0];
  }
  const proximos = validos
    .map(t => ({ t, start: fechaDe(t.startTime) }))
    .filter((x): x is { t: T; start: Date } => {
      if (!x.start) return false;
      const delta = x.start.getTime() - ahora.getTime();
      return delta >= 0 && delta <= MARGEN_ANTES_MS;
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime());
  return proximos[0]?.t ?? null;
}

export function inicioDia(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** Ventana del libro. Sin día elegido: el turno vigente (incluye la noche que empezó ayer). Con día: ese calendario. */
export function rangoLibro(
  turno: TurnoLibro | null,
  dia: Date | null,
  ahora: Date,
): { from: Date; to: Date } {
  if (dia) {
    const from = inicioDia(dia);
    const to = new Date(from);
    to.setDate(to.getDate() + 1);
    return { from, to };
  }
  const start = turno ? fechaDe(turno.startTime) : null;
  if (start && turno && start.getTime() <= ahora.getTime() + MARGEN_ANTES_MS) {
    const from = new Date(start.getTime() - 60 * 60 * 1000);
    const end = finTurno(turno, start);
    const to = new Date(Math.max(end.getTime() + 2 * 60 * 60 * 1000, ahora.getTime() + 2 * 60 * 60 * 1000));
    return { from, to };
  }
  const from = inicioDia(ahora);
  const to = new Date(from);
  to.setDate(to.getDate() + 1);
  return { from, to };
}

export function quienesAdentro<T extends MovimientoLibro>(entries: T[]): T[] {
  const ultimo = new Map<string, T>();
  const ordenados = entries
    .filter(e => (e.type === 'ingreso' || e.type === 'egreso') && e.identificador)
    .sort((a, b) => (fechaDe(a.createdAt)?.getTime() || 0) - (fechaDe(b.createdAt)?.getTime() || 0));
  for (const e of ordenados) {
    ultimo.set(claveAcceso(e.identificador || ''), e);
  }
  return [...ultimo.values()]
    .filter(e => e.type === 'ingreso')
    .sort((a, b) => (fechaDe(b.createdAt)?.getTime() || 0) - (fechaDe(a.createdAt)?.getTime() || 0));
}

export function estadoEnObjetivo(entries: MovimientoLibro[], identificador: string): 'ADENTRO' | 'AFUERA' {
  const clave = claveAcceso(identificador);
  if (!clave) return 'AFUERA';
  const propios = entries
    .filter(e => (e.type === 'ingreso' || e.type === 'egreso') && e.identificador && claveAcceso(e.identificador) === clave)
    .sort((a, b) => (fechaDe(b.createdAt)?.getTime() || 0) - (fechaDe(a.createdAt)?.getTime() || 0));
  if (!propios.length || propios[0].type === 'egreso') return 'AFUERA';
  return 'ADENTRO';
}

export function textoRelevo(input: {
  autor: string;
  adentro: string[];
  incidentes: string[];
  consignasPendientes: number;
}): string {
  const adentro = input.adentro.length ? input.adentro.join(', ') : 'nadie registrado adentro';
  const incidentes = input.incidentes.length ? input.incidentes.join(' | ') : 'sin incidentes abiertos';
  const consignas = input.consignasPendientes > 0
    ? `${input.consignasPendientes} consigna${input.consignasPendientes === 1 ? '' : 's'} sin lectura de este usuario`
    : 'consignas leídas por este usuario';
  return `Relevo de ${input.autor}. Adentro: ${adentro}. Incidentes: ${incidentes}. ${consignas}.`;
}

const ROLES_STAFF_LIBRO = new Set([
  'ADMIN',
  'SUPERADMIN',
  'SUPER_ADMIN',
  'SP',
  'MANAGER',
  'SCHEDULER',
  'SUPERVISOR',
  'OPERATOR',
  'OPERADOR',
  'OPERADOR_CC',
  'HR_MANAGER',
  'HRMANAGER',
  'ADMIN_EMPRESA',
  'ADMIN_PRUEBA',
  'ADMIN_CAPACITACION',
  'SEGP',
  'SOPORTE',
  'PLANIFICACION',
  'PLANIFICADOR',
  'RRHH',
  'SUPERVISION',
]);

const ROLES_EMPLEADO_LIBRO = new Set(['EMPLOYEE', 'EMPLEADO', 'GUARDIA']);

function normalizarRolLibro(role: unknown): string {
  return String(role ?? '').trim().toUpperCase().replace(/\s+/g, '_');
}

/**
 * Quién abre el Libro en modo selector (ops/admin) vs guardia con turno.
 * Claims o system_users ganan aunque el mismo UID esté mal vinculado a un empleado.
 */
export function esSesionAdminLibro(input: {
  inSystemUsers: boolean;
  inEmpleados: boolean;
  tokenRole?: string | null;
  tokenType?: string | null;
  systemRole?: string | null;
}): boolean {
  const tokenRole = normalizarRolLibro(input.tokenRole);
  const tokenType = normalizarRolLibro(input.tokenType);
  const systemRole = normalizarRolLibro(input.systemRole);

  if (input.inSystemUsers) return true;
  if (ROLES_STAFF_LIBRO.has(tokenRole) || ROLES_STAFF_LIBRO.has(systemRole)) return true;
  if (tokenType === 'ADMIN' || tokenType === 'SYSTEM' || tokenType === 'STAFF') return true;
  if (tokenRole.includes('ADMIN') || systemRole.includes('ADMIN')) return true;
  if (ROLES_EMPLEADO_LIBRO.has(tokenRole) || ROLES_EMPLEADO_LIBRO.has(tokenType)) return false;
  if (!input.inEmpleados) return true;
  return false;
}

/**
 * Empresa del Libro en modo admin.
 * Quien puede ver todas (SuperAdmin / allEmpresas) usa la misma selección
 * que el Centro de Comando (localStorage), no un mix de tenants.
 */
export function resolverEmpresaLibroAdmin(input: {
  verTodas: boolean;
  empresaPerfil?: string | null;
  empresaGuardada?: string | null;
}): string {
  const perfil = String(input.empresaPerfil || '').trim();
  const guardada = String(input.empresaGuardada || '').trim();
  if (input.verTodas) return guardada || perfil;
  return perfil || guardada;
}

export function etiquetaEmpresaLibro(empresaId?: string | null): string {
  const id = String(empresaId || '').trim();
  if (!id) return 'Todas las empresas';
  if (id === 'bacarsa') return 'Bacar SA';
  if (id === 'pruebas_sa') return 'Pruebas SA';
  return id;
}
