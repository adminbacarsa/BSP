import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  etiquetaBotonRondasHoy,
  formatearFaltaRondaApp,
  msHastaProximaRondaApp,
  turnoPresenteParaRonda,
} from './rondaTipos.ts';

describe('etiquetaBotonRondasHoy', () => {
  it('sin circuitos usa Rondas', () => {
    assert.equal(etiquetaBotonRondasHoy([]), 'Rondas');
  });

  it('una ronda muestra el nombre', () => {
    assert.equal(etiquetaBotonRondasHoy([{ id: 'r1', nombre: 'Ronda perímetro' }]), 'Ronda perímetro');
  });

  it('varias muestran conteo', () => {
    assert.equal(
      etiquetaBotonRondasHoy([
        { id: 'a', nombre: 'Perímetro' },
        { id: 'b', nombre: 'Interior' },
      ]),
      'Rondas · 2',
    );
  });

  it('una ronda con frecuencia agrega faltante', () => {
    // 10:30 AR = 13:30 UTC; slot 10:00–12:00; completa a las 10:05 AR
    const nowMs = Date.UTC(2026, 11, 4, 13, 30, 0);
    const label = etiquetaBotonRondasHoy(
      [{ id: 'r1', nombre: 'Ronda perímetro', frecuenciaMinutos: 120, horaInicio: '08:00' }],
      { nowMs, lastCompletaMsByRondaId: { r1: Date.UTC(2026, 11, 4, 13, 5, 0) } },
    );
    assert.match(label, /^Ronda perímetro · en /);
  });
});

describe('msHastaProximaRondaApp', () => {
  it('slot sin completar → ahora (0)', () => {
    const nowMs = Date.UTC(2026, 11, 4, 13, 30, 0); // 10:30 AR
    const ms = msHastaProximaRondaApp({
      ronda: { frecuenciaMinutos: 120, horaInicio: '08:00' },
      nowMs,
      lastCompletaMs: null,
    });
    assert.equal(ms, 0);
  });

  it('slot completo → espera al fin del slot', () => {
    const nowMs = Date.UTC(2026, 11, 4, 13, 30, 0); // 10:30 AR; slot 10:00–12:00
    const last = Date.UTC(2026, 11, 4, 13, 5, 0); // 10:05 AR
    const ms = msHastaProximaRondaApp({
      ronda: { frecuenciaMinutos: 120, horaInicio: '08:00' },
      nowMs,
      lastCompletaMs: last,
    });
    assert.ok(ms != null && ms > 0);
    // hasta 12:00 AR = 15:00 UTC → 1.5 h
    assert.equal(ms, Date.UTC(2026, 11, 4, 15, 0, 0) - nowMs);
  });
});

describe('formatearFaltaRondaApp', () => {
  it('formatea minutos y horas', () => {
    assert.equal(formatearFaltaRondaApp(0), 'ahora');
    assert.equal(formatearFaltaRondaApp(12 * 60_000), 'en 12 min');
    assert.equal(formatearFaltaRondaApp(65 * 60_000), 'en 1 h 5 min');
  });
});

describe('turnoPresenteParaRonda', () => {
  it('exige presente o status PRESENT', () => {
    assert.equal(turnoPresenteParaRonda(null), false);
    assert.equal(turnoPresenteParaRonda({ isPresent: false }), false);
    assert.equal(turnoPresenteParaRonda({ isPresent: true }), true);
    assert.equal(turnoPresenteParaRonda({ status: 'PRESENT' }), true);
    assert.equal(turnoPresenteParaRonda({ isPresent: true, isFranco: true }), false);
  });
});
