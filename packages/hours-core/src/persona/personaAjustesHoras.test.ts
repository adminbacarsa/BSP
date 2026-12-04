import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { personaStatsToPayrollFigures, sumPersonaAjustesHoras } from './personaBook';

describe('sumPersonaAjustesHoras', () => {
  const start = new Date('2026-11-26T00:00:00');
  const end = new Date('2026-12-25T23:59:59');

  it('suma AJUSTE_HORAS y RETENCION_FALTANTE en el rango', () => {
    const byEmp = sumPersonaAjustesHoras(
      [
        { tipo: 'AJUSTE_HORAS', employeeId: 'e1', horas: 2, fecha: { toDate: () => new Date('2026-12-04T12:00:00') } },
        { tipo: 'RETENCION_FALTANTE', employeeId: 'e1', retencionHoras: 1.5, fecha: { toDate: () => new Date('2026-12-05T12:00:00') } },
        { tipo: 'CORRECCION_CODIGO', employeeId: 'e1', horas: 9, fecha: { toDate: () => new Date('2026-12-04T12:00:00') } },
        { tipo: 'AJUSTE_HORAS', employeeId: 'e2', horas: -1, fecha: { toDate: () => new Date('2026-10-01T12:00:00') } },
      ],
      start,
      end,
    );
    assert.equal(byEmp.e1, 3.5);
    assert.equal(byEmp.e2, undefined);
  });
});

describe('personaStatsToPayrollFigures', () => {
  it('el ajuste mueve teóricas, reales y bolsa 200', () => {
    const figures = personaStatsToPayrollFigures(
      {
        shifts: [],
        stats: {
          horasTeoricas: 160,
          horasCobertura: 160,
          horasDespliegue: 0,
          horasReales: 160,
          horasRealesCobertura: 160,
          horasRealesDespliegue: 0,
          horasExtra: 0,
          turnosConDatosReales: 0,
          totalDiurnas: 160,
          totalNocturnas: 0,
          extra50: 0,
          extra100: 0,
          plusFeriado: 0,
          totales: 160,
          desglose: { plan: 160, ext: 0, adv: 0, cobertura: 160, ft: 0, tura: 0, eventos: 0 },
        },
      } as any,
      8,
    );
    assert.equal(figures.acumulado.hsTeoricas, 168);
    assert.equal(figures.acumulado.hsReales, 168);
    assert.equal(figures.liquidacion200.bolsa, 168);
    assert.equal(figures.liquidacion200.hsSimples, 168);
  });
});
