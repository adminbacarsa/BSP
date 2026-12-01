import assert from 'node:assert/strict';
import test from 'node:test';
import {
  distanciaMetros,
  etiquetaModoPunto,
  formatearCoordenadas,
  parseCoordenadasPegadas,
  parsePayloadQrPunto,
  payloadQrPunto,
  puntoEnRadio,
  puntosActivos,
  resumenCumplimientoRonda,
} from './rondasLogic';
import type { ObjetivoRonda } from './rondasTypes';

const rondaBase = (): ObjetivoRonda => ({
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
      modo: 'qr_o_gps',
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
      lat: null,
      lng: null,
      radioM: 80,
      qrToken: 'DEF456',
    },
    {
      id: 'p3',
      nombre: 'Viejo',
      orden: 3,
      activo: false,
      modo: 'gps',
      lat: -34.61,
      lng: -58.41,
      radioM: 80,
      qrToken: 'XXX',
    },
  ],
});

test('solo cuenta puntos activos ordenados', () => {
  const activos = puntosActivos(rondaBase());
  assert.equal(activos.length, 2);
  assert.equal(activos[0].id, 'p1');
  assert.equal(activos[1].id, 'p2');
});

test('el QR serializa y parsea el punto', () => {
  const raw = payloadQrPunto({
    empresaId: 'bacarsa',
    objectiveId: 'obj-1',
    puntoId: 'p1',
    qrToken: 'ABC123',
  });
  assert.equal(raw, 'COSP-RONDA|v1|bacarsa|obj-1|p1|ABC123');
  const parsed = parsePayloadQrPunto(raw);
  assert.deepEqual(parsed, {
    empresaId: 'bacarsa',
    objectiveId: 'obj-1',
    puntoId: 'p1',
    qrToken: 'ABC123',
  });
  assert.equal(parsePayloadQrPunto('basura'), null);
});

test('GPS acepta dentro del radio y rechaza lejos', () => {
  const punto = rondaBase().puntos[0];
  const ok = puntoEnRadio(punto, { lat: -34.6001, lng: -58.4001 });
  assert.equal(ok.ok, true);
  assert.ok((ok.distanciaM ?? 0) < 80);
  const lejos = puntoEnRadio(punto, { lat: -34.7, lng: -58.5 });
  assert.equal(lejos.ok, false);
  assert.ok((lejos.distanciaM ?? 0) > 80);
  assert.ok(distanciaMetros(-34.6, -58.4, -34.6, -58.4) < 1);
});

test('cumplimiento: pendiente sin marcas, en curso parcial, al día completo', () => {
  const ronda = rondaBase();
  const now = Date.UTC(2026, 11, 1, 15, 0, 0);

  const vacio = resumenCumplimientoRonda({ ronda, marcas: [], nowMs: now });
  assert.equal(vacio.estado, 'PENDIENTE');
  assert.equal(vacio.puntosActivos, 2);
  assert.equal(vacio.puntosHechos, 0);

  const parcial = resumenCumplimientoRonda({
    ronda,
    marcas: [
      {
        objectiveId: 'obj-1',
        rondaId: 'r1',
        puntoRondaId: 'p1',
        createdAtMs: now - 10 * 60_000,
      },
    ],
    nowMs: now,
  });
  assert.equal(parcial.estado, 'EN_CURSO');
  assert.equal(parcial.puntosHechos, 1);
  assert.deepEqual(parcial.faltan, ['Depósito']);

  const completo = resumenCumplimientoRonda({
    ronda,
    marcas: [
      { objectiveId: 'obj-1', rondaId: 'r1', puntoRondaId: 'p1', createdAtMs: now - 5_000 },
      { objectiveId: 'obj-1', rondaId: 'r1', puntoRondaId: 'p2', createdAtMs: now - 1_000 },
    ],
    nowMs: now,
  });
  assert.equal(completo.estado, 'AL_DIA');
  assert.equal(completo.puntosHechos, 2);
});

test('etiqueta de modo legible', () => {
  assert.equal(etiquetaModoPunto('qr_o_gps'), 'QR o GPS');
  assert.equal(etiquetaModoPunto('qr_y_gps'), 'QR y GPS');
});

test('pega lat,lng en un solo texto', () => {
  assert.deepEqual(
    parseCoordenadasPegadas('-31.447922999134033, -64.35130491768902'),
    { lat: -31.447922999134033, lng: -64.35130491768902 },
  );
  assert.deepEqual(parseCoordenadasPegadas('-31.44,-64.35'), { lat: -31.44, lng: -64.35 });
  assert.deepEqual(parseCoordenadasPegadas('(-31.44; -64.35)'), { lat: -31.44, lng: -64.35 });
  assert.deepEqual(parseCoordenadasPegadas('-31.44 -64.35'), { lat: -31.44, lng: -64.35 });
  assert.equal(parseCoordenadasPegadas('-31.44'), null);
  assert.equal(parseCoordenadasPegadas('91, 0'), null);
  assert.equal(formatearCoordenadas(-31.5, -64.3), '-31.5, -64.3');
  assert.equal(formatearCoordenadas(null, -64.3), '');
});

test('validar marca: QR o GPS alcanza con uno', async () => {
  const { validarMarcaPunto, payloadQrPunto } = await import('./rondasLogic');
  const punto = rondaBase().puntos[0];
  const qr = payloadQrPunto({
    empresaId: 'bacarsa',
    objectiveId: 'obj-1',
    puntoId: 'p1',
    qrToken: 'ABC123',
  });
  const soloQr = validarMarcaPunto({
    punto: { ...punto, modo: 'qr_o_gps' },
    empresaId: 'bacarsa',
    objectiveId: 'obj-1',
    qrPayload: qr,
    coords: null,
  });
  assert.equal(soloQr.ok, true);
  assert.equal(soloQr.validacion, 'SOLO_QR');

  const soloGps = validarMarcaPunto({
    punto: { ...punto, modo: 'qr_o_gps' },
    empresaId: 'bacarsa',
    objectiveId: 'obj-1',
    coords: { lat: -34.6001, lng: -58.4001 },
  });
  assert.equal(soloGps.ok, true);
  assert.equal(soloGps.validacion, 'SOLO_GPS');
});
