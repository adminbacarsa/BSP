import assert from 'node:assert/strict';
import test from 'node:test';
import {
  abreIncidenteLibro,
  alertaCentroControl,
  elegirTurnoActivo,
  empresaDelObjetivo,
  esSesionAdminLibro,
  estadoEnObjetivo,
  etiquetaEmpresaLibro,
  quienesAdentro,
  rangoLibro,
  resolverEmpresaLibroAdmin,
  rutaArchivoLibro,
  textoRelevo,
} from '@/lib/libroGuardia/libroGuardia';

const noche = {
  id: 'n',
  objectiveId: 'obj-1',
  code: 'N',
  startTime: new Date(2026, 10, 29, 22, 0, 0),
  endTime: new Date(2026, 10, 30, 6, 0, 0),
};

test('el turno de noche que empezó ayer sigue vigente después de medianoche', () => {
  const ahora = new Date(2026, 10, 30, 1, 30, 0);
  const franco = { id: 'f', objectiveId: 'obj-1', code: 'F', startTime: new Date(2026, 10, 30, 0, 0, 0), endTime: new Date(2026, 10, 30, 8, 0, 0) };
  const elegido = elegirTurnoActivo([franco, noche], ahora);
  assert.equal(elegido?.id, 'n');
});

test('un franco o una licencia no abren el libro', () => {
  const ahora = new Date(2026, 10, 30, 10, 0, 0);
  const franco = { id: 'f', objectiveId: 'obj-1', code: 'FP', startTime: new Date(2026, 10, 30, 7, 0, 0), endTime: new Date(2026, 10, 30, 15, 0, 0) };
  assert.equal(elegirTurnoActivo([franco], ahora), null);
});

test('la ventana del turno nocturno incluye lo cargado antes de medianoche', () => {
  const ahora = new Date(2026, 10, 30, 1, 30, 0);
  const { from, to } = rangoLibro(noche, null, ahora);
  assert.ok(from.getTime() <= new Date(2026, 10, 29, 22, 0, 0).getTime());
  assert.ok(to.getTime() > new Date(2026, 10, 30, 6, 0, 0).getTime());
});

test('un día elegido corta la ventana a ese calendario', () => {
  const dia = new Date(2026, 10, 28, 15, 0, 0);
  const { from, to } = rangoLibro(noche, dia, new Date(2026, 10, 30, 1, 0, 0));
  assert.equal(from.getDate(), 28);
  assert.equal(from.getHours(), 0);
  assert.equal(to.getDate(), 29);
  assert.equal(to.getHours(), 0);
});

test('quien egresó deja de figurar adentro', () => {
  const id = '35111222';
  const entries = [
    { id: '1', type: 'ingreso', identificador: id, createdAt: new Date(2026, 10, 30, 8, 0, 0), personaNombre: 'García' },
    { id: '2', type: 'egreso', identificador: '35 111 222', createdAt: new Date(2026, 10, 30, 12, 0, 0), personaNombre: 'García' },
    { id: '3', type: 'ingreso', identificador: 'AB123CD', createdAt: new Date(2026, 10, 30, 9, 0, 0), personaNombre: 'AB123CD' },
  ];
  const adentro = quienesAdentro(entries);
  assert.deepEqual(adentro.map(e => e.id), ['3']);
  assert.equal(estadoEnObjetivo(entries, '35111222'), 'AFUERA');
  assert.equal(estadoEnObjetivo(entries, 'ab 123 cd'), 'ADENTRO');
});

test('SOS y robo alertan; una ronda no abre incidente', () => {
  assert.equal(abreIncidenteLibro('sos', 'SINIESTRO', 'CRITICA'), true);
  assert.equal(alertaCentroControl('novedad', 'ROBO_HURTO', 'ALTA'), true);
  assert.equal(abreIncidenteLibro('ronda', 'RONDA', 'BAJA'), false);
  assert.equal(alertaCentroControl('ronda', 'RONDA', 'BAJA'), false);
});

test('la empresa del objetivo manda sobre la de la sesión', () => {
  assert.equal(empresaDelObjetivo('bacarsa', 'otra'), 'bacarsa');
  assert.equal(empresaDelObjetivo('', '  otra  '), 'otra');
  assert.equal(empresaDelObjetivo(), '');
});

test('la evidencia del libro queda bajo la empresa', () => {
  assert.equal(
    rutaArchivoLibro('bacarsa', 'obj-1', '1_img'),
    'libro_guardia/bacarsa/obj-1/1_img',
  );
  assert.throws(() => rutaArchivoLibro('', 'obj-1', '1_img'));
});

test('el relevo nombra a quien sigue adentro', () => {
  const texto = textoRelevo({
    autor: 'Ana Pérez',
    adentro: ['García'],
    incidentes: [],
    consignasPendientes: 1,
  });
  assert.match(texto, /Ana Pérez/);
  assert.match(texto, /García/);
  assert.match(texto, /1 consigna/);
});

test('admin con UID mal vinculado a un empleado sigue en modo selector', () => {
  assert.equal(esSesionAdminLibro({
    inSystemUsers: true,
    inEmpleados: true,
    tokenRole: 'ADMIN',
  }), true);
  assert.equal(esSesionAdminLibro({
    inSystemUsers: false,
    inEmpleados: true,
    tokenRole: 'SUPER_ADMIN',
  }), true);
  assert.equal(esSesionAdminLibro({
    inSystemUsers: false,
    inEmpleados: true,
    tokenType: 'ADMIN',
  }), true);
});

test('guardia sin claims de staff abre como empleado', () => {
  assert.equal(esSesionAdminLibro({
    inSystemUsers: false,
    inEmpleados: true,
    tokenRole: 'EMPLOYEE',
  }), false);
  assert.equal(esSesionAdminLibro({
    inSystemUsers: false,
    inEmpleados: false,
  }), true);
});

test('admin multiempresa del Libro respeta la empresa guardada del Centro de Comando', () => {
  assert.equal(resolverEmpresaLibroAdmin({
    verTodas: true,
    empresaPerfil: 'bacarsa',
    empresaGuardada: 'pruebas_sa',
  }), 'pruebas_sa');
  assert.equal(resolverEmpresaLibroAdmin({
    verTodas: true,
    empresaPerfil: 'bacarsa',
    empresaGuardada: '',
  }), 'bacarsa');
  assert.equal(resolverEmpresaLibroAdmin({
    verTodas: false,
    empresaPerfil: 'bacarsa',
    empresaGuardada: 'pruebas_sa',
  }), 'bacarsa');
  assert.equal(etiquetaEmpresaLibro('pruebas_sa'), 'Pruebas SA');
});
