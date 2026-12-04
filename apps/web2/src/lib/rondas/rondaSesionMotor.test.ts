import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aplicarQrSesion,
  aplicarTickGps,
  draftSesionInicio,
  DWELL_GPS_MS,
  normPhoneRonda,
  textoIntencionIniciarRonda,
} from './rondaSesionMotor';
import { payloadQrPunto } from './rondasLogic';
import type { ObjetivoRonda, RondaSesion } from './rondasTypes';

const ronda = (): ObjetivoRonda => ({
  id: 'r1',
  empresaId: 'bacarsa',
  clientId: 'c1',
  clientName: 'Cliente',
  objectiveId: 'obj-1',
  objectiveName: 'Objetivo 1',
  nombre: 'Perímetro',
  activo: true,
  frecuenciaMinutos: 120,
  puntos: [
    {
      id: 'p1',
      nombre: 'Portón',
      orden: 1,
      activo: true,
      modo: 'gps',
      lat: -34.6,
      lng: -58.4,
      radioM: 80,
      qrToken: 'ABC123',
    },
    {
      id: 'p2',
      nombre: 'Depósito',
      orden: 2,
      activo: true,
      modo: 'qr',
      lat: -34.601,
      lng: -58.401,
      radioM: 80,
      qrToken: 'DEF456',
    },
    {
      id: 'p3',
      nombre: 'Patio',
      orden: 3,
      activo: true,
      modo: 'qr_o_gps',
      lat: -34.602,
      lng: -58.402,
      radioM: 50,
      qrToken: 'GHI789',
    },
  ],
});

function sesionBase(nowMs: number): RondaSesion {
  return {
    id: 's1',
    ...draftSesionInicio({
      empresaId: 'bacarsa',
      clientId: 'c1',
      clientName: 'Cliente',
      objectiveId: 'obj-1',
      objectiveName: 'Objetivo 1',
      rondaId: 'r1',
      rondaNombre: 'Perímetro',
      employeeId: 'e1',
      empleadoNombre: 'Guardia',
      phoneNorm: '+54 9 351 555-1234',
      canalInicio: 'WA',
      nowMs,
    }),
  };
}

test('normPhoneRonda saca 549 y no dígitos', () => {
  assert.equal(normPhoneRonda('+54 9 351 555-1234'), '3515551234');
  assert.equal(normPhoneRonda('5493515551234'), '3515551234');
});

test('textoIntencionIniciarRonda', () => {
  assert.equal(textoIntencionIniciarRonda('ronda'), true);
  assert.equal(textoIntencionIniciarRonda('Iniciar ronda porfa'), true);
  assert.equal(textoIntencionIniciarRonda('iniciar la ronda'), true);
  assert.equal(textoIntencionIniciarRonda('hola'), false);
});

test('geocerca no marca hasta cumplir dwell', () => {
  const now = 1_700_000_000_000;
  const s0 = sesionBase(now);
  const t1 = aplicarTickGps({
    sesion: s0,
    ronda: ronda(),
    coords: { lat: -34.6, lng: -58.4 },
    nowMs: now + 1_000,
    canal: 'WA',
  });
  assert.equal(t1.nuevasMarcas.length, 0);
  assert.ok(t1.sesion.dwellByPunto?.p1);

  const t2 = aplicarTickGps({
    sesion: t1.sesion,
    ronda: ronda(),
    coords: { lat: -34.6, lng: -58.4 },
    nowMs: now + 1_000 + DWELL_GPS_MS,
    canal: 'WA',
  });
  assert.equal(t2.nuevasMarcas.length, 1);
  assert.equal(t2.nuevasMarcas[0].puntoId, 'p1');
  assert.equal(t2.nuevasMarcas[0].origen, 'GPS_GEOCERCA');
  assert.ok(t2.sesion.puntosHechos.includes('p1'));
});

test('geocerca no marca punto solo-QR', () => {
  const now = 1_700_000_000_000;
  const s0 = sesionBase(now);
  const t = aplicarTickGps({
    sesion: s0,
    ronda: ronda(),
    coords: { lat: -34.601, lng: -58.401 },
    nowMs: now + DWELL_GPS_MS + 5_000,
    canal: 'APP',
    dwellMs: 0,
  });
  assert.equal(t.nuevasMarcas.some((m) => m.puntoId === 'p2'), false);
});

test('salir del radio reinicia dwell', () => {
  const now = 1_700_000_000_000;
  const s0 = sesionBase(now);
  const t1 = aplicarTickGps({
    sesion: s0,
    ronda: ronda(),
    coords: { lat: -34.6, lng: -58.4 },
    nowMs: now + 1_000,
    canal: 'WA',
  });
  const t2 = aplicarTickGps({
    sesion: t1.sesion,
    ronda: ronda(),
    coords: { lat: -35, lng: -58 },
    nowMs: now + 5_000,
    canal: 'WA',
  });
  assert.equal(t2.sesion.dwellByPunto?.p1, undefined);
});

test('QR marca punto solo-QR y completa con GPS previos', () => {
  const now = 1_700_000_000_000;
  let s = sesionBase(now);
  // Cascada: solo p1 (GPS) → QR p2 → GPS p3. No se salta el QR.
  const gps = aplicarTickGps({
    sesion: s,
    ronda: ronda(),
    coords: { lat: -34.6, lng: -58.4 },
    nowMs: now + DWELL_GPS_MS,
    canal: 'WA',
    dwellMs: 0,
  });
  s = gps.sesion;
  assert.ok(s.puntosHechos.includes('p1'));
  assert.equal(s.puntosHechos.includes('p3'), false);

  const qr = payloadQrPunto({
    empresaId: 'bacarsa',
    objectiveId: 'obj-1',
    puntoId: 'p2',
    qrToken: 'DEF456',
  });
  const res = aplicarQrSesion({
    sesion: s,
    ronda: ronda(),
    qrPayload: qr,
    nowMs: now + DWELL_GPS_MS + 1_000,
    canal: 'WA',
  });
  assert.equal(res.ok, true);
  assert.equal(res.marca?.puntoId, 'p2');
  s = res.sesion;

  const gps3 = aplicarTickGps({
    sesion: s,
    ronda: ronda(),
    coords: { lat: -34.602, lng: -58.402 },
    nowMs: now + DWELL_GPS_MS + 2_000,
    canal: 'WA',
    dwellMs: 0,
  });
  assert.ok(gps3.sesion.puntosHechos.includes('p3'));
  assert.equal(gps3.sesion.estado, 'COMPLETA');
});

test('al completar todos los puntos deja COMPLETA con completedAtMs', () => {
  const now = 1_700_000_000_000;
  const r: ObjetivoRonda = {
    ...ronda(),
    puntos: [
      {
        id: 'solo',
        nombre: 'Único',
        orden: 1,
        activo: true,
        modo: 'gps',
        lat: -34.6,
        lng: -58.4,
        radioM: 80,
        qrToken: 'X1',
      },
    ],
  };
  const t = aplicarTickGps({
    sesion: sesionBase(now),
    ronda: r,
    coords: { lat: -34.6, lng: -58.4 },
    nowMs: now + 5_000,
    canal: 'APP',
    dwellMs: 0,
  });
  assert.equal(t.sesion.estado, 'COMPLETA');
  assert.equal(t.sesion.completedAtMs, now + 5_000);
});

test('cascada GPS: un solo punto por tick aunque estén cerca', () => {
  const now = 1_700_000_000_000;
  const r: ObjetivoRonda = {
    ...ronda(),
    medioDesplazamiento: 'PIE',
    puntos: [
      {
        id: 'a',
        nombre: 'A',
        orden: 1,
        activo: true,
        modo: 'gps',
        lat: -34.6,
        lng: -58.4,
        radioM: 80,
        qrToken: 'A1',
      },
      {
        id: 'b',
        nombre: 'B',
        orden: 2,
        activo: true,
        modo: 'gps',
        lat: -34.60001,
        lng: -58.40001,
        radioM: 80,
        qrToken: 'B1',
      },
      {
        id: 'c',
        nombre: 'C',
        orden: 3,
        activo: true,
        modo: 'gps',
        lat: -34.60002,
        lng: -58.40002,
        radioM: 80,
        qrToken: 'C1',
      },
    ],
  };
  const s0 = sesionBase(now);
  // Exacto en A: radioM 80 marcaría los 3; la cascada solo A.
  const t = aplicarTickGps({
    sesion: s0,
    ronda: r,
    coords: { lat: -34.6, lng: -58.4 },
    nowMs: now + 1_000,
    canal: 'APP',
    dwellMs: 0,
  });
  assert.equal(t.nuevasMarcas.length, 1);
  assert.equal(t.nuevasMarcas[0].puntoId, 'a');
  assert.deepEqual(t.sesion.puntosHechos, ['a']);
});

test('geocerca respeta radioM del punto (no el default del medio)', () => {
  const now = 1_700_000_000_000;
  const r: ObjetivoRonda = {
    ...ronda(),
    medioDesplazamiento: 'PIE',
    puntos: [
      {
        id: 'p1',
        nombre: 'Portón',
        orden: 1,
        activo: true,
        modo: 'gps',
        lat: -34.6,
        lng: -58.4,
        radioM: 5,
        qrToken: 'ABC123',
      },
    ],
  };
  // ~9 m al norte: fuera de radioM 5 aunque el medio PIE sea 10.
  const lejos = aplicarTickGps({
    sesion: sesionBase(now),
    ronda: r,
    coords: { lat: -34.59992, lng: -58.4 },
    nowMs: now + 5_000,
    canal: 'APP',
    dwellMs: 0,
  });
  assert.equal(lejos.nuevasMarcas.length, 0);

  const cerca = aplicarTickGps({
    sesion: sesionBase(now),
    ronda: { ...r, puntos: [{ ...r.puntos[0], radioM: 25 }] },
    coords: { lat: -34.59992, lng: -58.4 },
    nowMs: now + 5_000,
    canal: 'APP',
    dwellMs: 0,
  });
  assert.equal(cerca.nuevasMarcas.length, 1);
});

test('sesión vencida no acepta ticks', () => {
  const now = 1_700_000_000_000;
  const s0 = sesionBase(now);
  s0.expiresAtMs = now + 100;
  const t = aplicarTickGps({
    sesion: s0,
    ronda: ronda(),
    coords: { lat: -34.6, lng: -58.4 },
    nowMs: now + 5_000,
    canal: 'WA',
    dwellMs: 0,
  });
  assert.equal(t.vencida, true);
  assert.equal(t.sesion.estado, 'INCOMPLETA');
  assert.equal(t.sesion.closedReason, 'TIMEOUT');
  assert.equal(t.nuevasMarcas.length, 0);
});
