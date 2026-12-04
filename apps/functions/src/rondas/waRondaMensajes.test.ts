import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  msgAyudaRonda,
  msgQrIllegibleFoto,
  msgRondaIniciada,
  msgSinCircuito,
  msgSinSesion,
  msgSinTurno,
  msgRondaCancelada,
  msgYaActiva,
  textoCancelaRonda,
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

describe('textoCancelaRonda', () => {
  it('detecta cancelar / cerrar / detener', () => {
    assert.equal(textoCancelaRonda('cancelar ronda'), true);
    assert.equal(textoCancelaRonda('Cerrar ronda'), true);
    assert.equal(textoCancelaRonda('detener ronda'), true);
    assert.equal(textoCancelaRonda('ronda'), false);
  });
});

describe('mensajes WA ronda', () => {
  it('apuntan a sticker cámara / App, no a pegar texto en WA', () => {
    assert.match(msgAyudaRonda(), /cámara|App COSP/i);
    assert.match(msgAyudaRonda(), /grupo SP|ubicación en vivo/i);
    assert.doesNotMatch(msgAyudaRonda(), /pegá el texto/i);
    assert.match(WA_RONDA_QR_HINT, /sin cargar celular|App COSP/i);
    assert.match(msgRondaIniciada({ rondaNombre: 'Perímetro' }), /cámara|App COSP/i);
    assert.doesNotMatch(msgRondaIniciada({ rondaNombre: 'Perímetro' }), /COSP-RONDA\|/);
    assert.match(msgYaActiva('Perímetro', 12), /cancelar ronda|ubicaci/i);
    assert.match(msgRondaCancelada('Perímetro'), /incompleta|inici/i);
    assert.match(msgAyudaRonda(), /cancelar ronda/i);
    assert.match(msgQrIllegibleFoto(), /cámara|App COSP/i);
    assert.doesNotMatch(msgSinTurno(), /Libro/i);
    assert.match(msgSinTurno(), /Presente/i);
    assert.match(msgAyudaRonda(), /Presente/i);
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
    assert.ok(WA_RONDA_QR_HINT.length > 20);
    assert.match(WA_RONDA_QR_HINT, /cámara|App/i);
  });
});
