import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { etiquetaBotonRondasHoy } from './rondaTipos.ts';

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
