import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  msgAyudaRonda,
  msgQrIllegibleFoto,
  msgRondaIniciada,
  msgSinCircuito,
  msgSinSesion,
  msgSinTurno,
  msgYaActiva,
  textoPideAyudaRonda,
  WA_RONDA_QR_HINT,
} from './waRondaMensajes';

describe('textoPideAyudaRonda', () => {
  it('detecta ayuda / help / ?', () => {
    assert.equal(textoPideAyudaRonda('ayuda'), true);
    assert.equal(textoPideAyudaRonda('Ayuda ronda'), true);
    assert.equal(textoPideAyudaRonda('ronda ayuda'), true);
    assert.equal(textoPideAyudaRonda('?'), true);
    assert.equal(textoPideAyudaRonda('ronda'), false);
  });
});

describe('mensajes WA ronda', () => {
  it('prefieren texto QR sobre foto', () => {
    assert.match(msgAyudaRonda(), /COSP-RONDA/);
    assert.match(msgAyudaRonda(), /grupo SP|App COSP/i);
    assert.match(msgAyudaRonda(), /más confiable que mandar foto|texto del código/i);
    assert.match(msgRondaIniciada({ rondaNombre: 'Perímetro' }), /COSP-RONDA/);
    assert.doesNotMatch(msgRondaIniciada({ rondaNombre: 'Perímetro' }), /foto del QR/i);
    assert.match(msgYaActiva('Perímetro', 12), /COSP-RONDA/);
    assert.match(msgQrIllegibleFoto(), /Pegá el texto/);
    assert.doesNotMatch(msgSinTurno(), /Libro/i);
    assert.doesNotMatch(msgSinSesion(), /Libro/i);
  });

  it('sin circuito nombra el objetivo', () => {
    assert.match(msgSinCircuito('Casa Matriz'), /Casa Matriz/);
  });

  it('inicio avisa otras rondas', () => {
    const t = msgRondaIniciada({
      rondaNombre: 'Perímetro',
      objectiveName: 'Obrador',
      otrasRondas: ['Interior', 'Perímetro'],
    });
    assert.match(t, /Perímetro/);
    assert.match(t, /Interior/);
    assert.match(t, /App/);
  });

  it('hint compartido no vacío', () => {
    assert.ok(WA_RONDA_QR_HINT.includes('COSP-RONDA'));
  });
});
