import assert from 'node:assert/strict';
import test from 'node:test';
import {
  distanciaMetros,
  etiquetaDiasRonda,
  etiquetaMedioRonda,
  etiquetaModoPunto,
  velocidadKmhMedio,
  formatearCoordenadas,
  minutosCaminandoEntre,
  parseCoordenadasPegadas,
  parseHoraHhMm,
  parsePayloadQrPunto,
  payloadQrPunto,
  urlQrPunto,
  extraerPayloadQrRonda,
  RONDA_QR_MARCA_BASE_URL,
  puntoEnRadio,
  radioEfectivoPunto,
  radioGpsPorMedio,
  RADIO_GPS_PIE_M,
  RADIO_GPS_VEHICULO_M,
  puntosActivos,
  contarVueltasEsperadas,
  contarVueltasNoRealizadas,
  clasificarAgendaRonda,
  evaluarDemoraRonda,
  proximaVueltaMs,
  rangoMarcasCircuitoVivo,
  resumenCumplimientoRonda,
  resumenRepeticionesRonda,
  resumenTiemposRonda,
  sugerirTiemposDesdeGps,
  umbralAlertaTramoMin,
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
  const url = urlQrPunto({
    empresaId: 'bacarsa',
    objectiveId: 'obj-1',
    puntoId: 'p1',
    qrToken: 'ABC123',
  });
  assert.ok(url.startsWith(RONDA_QR_MARCA_BASE_URL));
  assert.equal(extraerPayloadQrRonda(url), raw);
  assert.equal(extraerPayloadQrRonda(raw), raw);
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

test('radio GPS por medio: pie 10 m / moto-auto 20 m', () => {
  assert.equal(radioGpsPorMedio('PIE'), RADIO_GPS_PIE_M);
  assert.equal(radioGpsPorMedio('MOTO'), RADIO_GPS_VEHICULO_M);
  assert.equal(radioGpsPorMedio('AUTO'), RADIO_GPS_VEHICULO_M);
  const punto = { lat: -34.6, lng: -58.4, radioM: 80 };
  // ~5 m al norte: a pie y moto dentro
  const cerca = { lat: -34.599955, lng: -58.4 };
  assert.equal(puntoEnRadio(punto, cerca, { radioM: RADIO_GPS_PIE_M }).ok, true);
  // ~15 m al norte: a pie fuera, en moto dentro
  const media = { lat: -34.599865, lng: -58.4 };
  const pie = puntoEnRadio(punto, media, { radioM: RADIO_GPS_PIE_M });
  const moto = puntoEnRadio(punto, media, { radioM: RADIO_GPS_VEHICULO_M });
  assert.equal(pie.ok, false);
  assert.equal(moto.ok, true);
  assert.equal(puntoEnRadio({ lat: 0, lng: 0, radioM: 80 }, cerca).ok, false);
});

test('radioEfectivoPunto prioriza radioM del punto', () => {
  assert.equal(radioEfectivoPunto({ radioM: 25 }, 'PIE'), 25);
  assert.equal(radioEfectivoPunto({ radioM: 0 }, 'PIE'), RADIO_GPS_PIE_M);
  assert.equal(radioEfectivoPunto({ radioM: 0 }, 'MOTO'), RADIO_GPS_VEHICULO_M);
  const punto = { lat: -34.6, lng: -58.4, radioM: 25 };
  const a15 = { lat: -34.599865, lng: -58.4 };
  assert.equal(puntoEnRadio(punto, a15, { radioM: radioEfectivoPunto(punto, 'PIE') }).ok, true);
});

test('cumplimiento: pendiente sin marcas, en curso parcial, al día completo', () => {
  const ronda = rondaBase();
  // 00:03 AR → dentro de gracia ±5 min del horario 00:00 → pendiente (por iniciar)
  const enGracia = Date.UTC(2026, 11, 1, 3, 3, 0);
  const vacioGracia = resumenCumplimientoRonda({ ronda, marcas: [], nowMs: enGracia });
  assert.equal(vacioGracia.estado, 'PENDIENTE');
  assert.equal(vacioGracia.puntosActivos, 2);
  assert.equal(vacioGracia.puntosHechos, 0);

  // 00:30 AR sin marcas → atrasada (gracia vencida)
  const now = Date.UTC(2026, 11, 1, 3, 30, 0);
  const vacioTarde = resumenCumplimientoRonda({ ronda, marcas: [], nowMs: now });
  assert.equal(vacioTarde.estado, 'ATRASADA');

  // 09:10 AR sin marcas y frecuencia 60 → atrasada (gracia del slot 09:00 vencida)
  const atrasada = resumenCumplimientoRonda({
    ronda: { ...ronda, frecuenciaMinutos: 60, horaInicio: '00:00' },
    marcas: [],
    nowMs: Date.UTC(2026, 11, 1, 12, 10, 0),
  });
  assert.equal(atrasada.estado, 'ATRASADA');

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

test('parseHoraHhMm y etiquetas de agenda', () => {
  assert.deepEqual(parseHoraHhMm('08:30'), { h: 8, m: 30 });
  assert.equal(parseHoraHhMm('25:00'), null);
  assert.equal(etiquetaDiasRonda([]), 'Todos los días');
  assert.equal(etiquetaDiasRonda([1, 5]), 'Lun·Vie');
  assert.equal(etiquetaMedioRonda('PIE'), 'A pie');
  assert.equal(etiquetaMedioRonda('MOTO'), 'Moto');
  assert.equal(etiquetaMedioRonda('AUTO'), 'Auto');
  assert.equal(velocidadKmhMedio('MOTO'), 25);
  assert.equal(velocidadKmhMedio('AUTO'), 30);
});

test('resumenTiemposRonda suma permanencias y tramos manuales', () => {
  const ronda: ObjetivoRonda = {
    ...rondaBase(),
    margenAlertaMinutos: 5,
    puntos: [
      {
        id: 'p1',
        nombre: 'A',
        orden: 1,
        activo: true,
        modo: 'gps',
        lat: -34.6,
        lng: -58.4,
        radioM: 80,
        qrToken: 'A',
        minutosEnPunto: 2,
        minutosHastaSiguiente: 10,
      },
      {
        id: 'p2',
        nombre: 'B',
        orden: 2,
        activo: true,
        modo: 'gps',
        lat: -34.601,
        lng: -58.401,
        radioM: 80,
        qrToken: 'B',
        minutosEnPunto: 1,
        minutosHastaSiguiente: 8,
      },
    ],
  };
  const t = resumenTiemposRonda(ronda);
  assert.equal(t.minutosEnPuntos, 3);
  assert.equal(t.minutosDesplazamiento, 18);
  assert.equal(t.duracionEstimadaMinutos, 21);
  assert.equal(t.umbralAlertaVueltaMinutos, 26);
  assert.equal(t.tramos.length, 2);
  assert.equal(umbralAlertaTramoMin(ronda, 'p1'), 15);
});

test('demora sin marcas: solo el horario vigente (no acumula 12 huecos)', () => {
  const ronda = {
    ...rondaBase(),
    frecuenciaMinutos: 60,
    horaInicio: '00:00',
  };
  // 12:10 AR = 15:10 UTC → slot 12:00 abierto vacío, gracia ±5 min ya vencida
  const now = Date.UTC(2026, 11, 1, 15, 10, 0);
  assert.equal(contarVueltasEsperadas(ronda, now), 12);
  assert.equal(contarVueltasNoRealizadas(ronda, [], now), 12);
  const demora = evaluarDemoraRonda({ ronda, marcas: [], nowMs: now });
  assert.ok(demora);
  assert.equal(demora?.tipo, 'VUELTA');
  assert.match(String(demora?.mensaje), /12:00|no realizada/i);
  assert.doesNotMatch(String(demora?.mensaje), /12 rondas no realizadas/);
});

test('agenda: vuelta hecha en slot actual → sin demora aunque haya huecos viejos', () => {
  const ronda = {
    ...rondaBase(),
    frecuenciaMinutos: 60,
    horaInicio: '08:00',
  };
  // 16:10 AR = 19:10 UTC · slot 16:00–17:00 completa; huecos previos no pintan DEMORA
  const now = Date.UTC(2026, 11, 1, 19, 10, 0);
  const marcas = [
    { objectiveId: 'obj-1', rondaId: 'r1', puntoRondaId: 'p1', createdAtMs: Date.UTC(2026, 11, 1, 19, 2, 0) },
    { objectiveId: 'obj-1', rondaId: 'r1', puntoRondaId: 'p2', createdAtMs: Date.UTC(2026, 11, 1, 19, 3, 0) },
  ];
  assert.equal(evaluarDemoraRonda({ ronda, marcas, nowMs: now }), null);
  const res = resumenCumplimientoRonda({ ronda, marcas, nowMs: now });
  assert.equal(res.estado, 'AL_DIA');
  assert.ok((res.vueltasNoRealizadas ?? 0) > 0);
});

test('agenda: ±5 min del horario → por iniciar, sin demora', () => {
  const ronda = {
    ...rondaBase(),
    frecuenciaMinutos: 60,
    horaInicio: '08:00',
  };
  // 07:58 AR = 10:58 UTC · 2 min antes de la primera
  const beforeFirst = Date.UTC(2026, 11, 1, 10, 58, 0);
  const agenda = clasificarAgendaRonda({ ronda, marcas: [], nowMs: beforeFirst });
  assert.equal(agenda.porIniciar, true);
  assert.equal(agenda.demora, null);
  assert.equal(evaluarDemoraRonda({ ronda, marcas: [], nowMs: beforeFirst }), null);

  // Slot 16:00 completa · 16:58 AR → por iniciar la de 17:00
  const nearNext = Date.UTC(2026, 11, 1, 19, 58, 0);
  const marcasOk = [
    { objectiveId: 'obj-1', rondaId: 'r1', puntoRondaId: 'p1', createdAtMs: Date.UTC(2026, 11, 1, 19, 2, 0) },
    { objectiveId: 'obj-1', rondaId: 'r1', puntoRondaId: 'p2', createdAtMs: Date.UTC(2026, 11, 1, 19, 3, 0) },
  ];
  const agendaProx = clasificarAgendaRonda({ ronda, marcas: marcasOk, nowMs: nearNext });
  assert.equal(agendaProx.porIniciar, true);
  assert.equal(agendaProx.demora, null);
});

test('stepper vivo: sesión ACTIVA no arrastra marcas de la vuelta anterior', () => {
  const ronda = {
    ...rondaBase(),
    frecuenciaMinutos: 60,
    horaInicio: '08:00',
  };
  const sesionStart = Date.UTC(2026, 11, 1, 19, 1, 0); // 16:01 AR
  const now = Date.UTC(2026, 11, 1, 19, 5, 0);
  const { desdeMs } = rangoMarcasCircuitoVivo({
    ronda,
    nowMs: now,
    sesionStartedAtMs: sesionStart,
  });
  assert.equal(desdeMs, sesionStart);
});

test('repeticiones desde horaInicio 08:00 cada 60 min', () => {
  const ronda = {
    ...rondaBase(),
    frecuenciaMinutos: 60,
    horaInicio: '08:00',
  };
  // 10:30 AR = 13:30 UTC → slots cerrados 08–09 y 09–10 (2); próxima 11:00
  const now = Date.UTC(2026, 11, 1, 13, 30, 0);
  assert.equal(contarVueltasEsperadas(ronda, now), 2);
  const reps = resumenRepeticionesRonda({ ronda, marcas: [], nowMs: now });
  assert.equal(reps.esperadas, 2);
  assert.equal(reps.hechas, 0);
  assert.equal(reps.noRealizadas, 2);
  assert.ok(reps.slotActual);
  assert.equal(reps.slotActual?.index, 2); // 10:00–11:00 en curso
  const prox = proximaVueltaMs(ronda, now);
  assert.ok(prox);
  // 11:00 AR = 14:00 UTC
  assert.equal(prox, Date.UTC(2026, 11, 1, 14, 0, 0));

  // Una vuelta completa en 08:00–09:00 → 1 hecha, 1 no realizada
  const marcasOk = [
    { objectiveId: 'obj-1', rondaId: 'r1', puntoRondaId: 'p1', createdAtMs: Date.UTC(2026, 11, 1, 11, 10, 0) },
    { objectiveId: 'obj-1', rondaId: 'r1', puntoRondaId: 'p2', createdAtMs: Date.UTC(2026, 11, 1, 11, 20, 0) },
  ];
  const reps2 = resumenRepeticionesRonda({ ronda, marcas: marcasOk, nowMs: now });
  assert.equal(reps2.hechas, 1);
  assert.equal(reps2.noRealizadas, 1);
});

test('evaluarDemoraRonda alerta tramo fuera de umbral', () => {
  const now = Date.UTC(2026, 11, 1, 15, 0, 0);
  const ronda: ObjetivoRonda = {
    ...rondaBase(),
    frecuenciaMinutos: null,
    horaInicio: null,
    margenAlertaMinutos: 2,
    puntos: [
      {
        id: 'p1',
        nombre: 'A',
        orden: 1,
        activo: true,
        modo: 'gps',
        lat: -34.6,
        lng: -58.4,
        radioM: 80,
        qrToken: 'A',
        minutosEnPunto: 1,
        minutosHastaSiguiente: 5,
      },
      {
        id: 'p2',
        nombre: 'B',
        orden: 2,
        activo: true,
        modo: 'gps',
        lat: -34.601,
        lng: -58.401,
        radioM: 80,
        qrToken: 'B',
        minutosEnPunto: 1,
        minutosHastaSiguiente: 5,
      },
    ],
  };
  const ok = evaluarDemoraRonda({
    ronda,
    marcas: [{ objectiveId: 'obj-1', rondaId: 'r1', puntoRondaId: 'p1', createdAtMs: now - 3 * 60_000 }],
    nowMs: now,
  });
  assert.equal(ok, null);

  const demora = evaluarDemoraRonda({
    ronda,
    marcas: [{ objectiveId: 'obj-1', rondaId: 'r1', puntoRondaId: 'p1', createdAtMs: now - 20 * 60_000 }],
    nowMs: now,
  });
  assert.ok(demora);
  assert.equal(demora!.tipo, 'TRAMO');
  assert.equal(demora!.puntoHastaId, 'p2');
});

test('sugerirTiemposDesdeGps estima caminando y no pisa manual', () => {
  const puntos = [
    {
      id: 'p1',
      nombre: 'A',
      orden: 1,
      activo: true,
      modo: 'gps' as const,
      lat: -34.6,
      lng: -58.4,
      radioM: 80,
      qrToken: 'A',
      minutosHastaSiguiente: 99,
      minutosEnPunto: 1,
    },
    {
      id: 'p2',
      nombre: 'B',
      orden: 2,
      activo: true,
      modo: 'gps' as const,
      lat: -34.601,
      lng: -58.401,
      radioM: 80,
      qrToken: 'B',
      minutosHastaSiguiente: null,
      minutosEnPunto: 1,
    },
  ];
  const out = sugerirTiemposDesdeGps(puntos, { keepManual: true });
  assert.equal(out[0].minutosHastaSiguiente, 99);
  assert.ok(out[1].minutosHastaSiguiente != null && out[1].minutosHastaSiguiente! >= 1);
  const camina = minutosCaminandoEntre(
    { lat: -34.6, lng: -58.4 },
    { lat: -34.601, lng: -58.401 },
  );
  assert.ok(camina.metros > 0);
  assert.ok(camina.minutos >= 1);
});
