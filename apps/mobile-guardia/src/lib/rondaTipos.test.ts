import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { etiquetaBotonRondasHoy, turnoPresenteParaRonda } from './rondaTipos.ts';

describe('etiquetaBotonRondasHoy', () => {
  it('sin circuitos usa Rondas', () => {
    assert.equal(etiquetaBotonRondasHoy([]), 'Rondas');
  });

  it('una ronda muestra el nombre', () => {
    assert.equal(etiquetaBotonRondasHoy([{ nombre: 'Ronda perímetro' }]), 'Ronda perímetro');
  });

  it('varias muestran conteo', () => {
    assert.equal(
      etiquetaBotonRondasHoy([{ nombre: 'Perímetro' }, { nombre: 'Interior' }]),
      'Rondas · 2',
    );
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
