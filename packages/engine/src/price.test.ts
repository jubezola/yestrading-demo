import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { getInstrument } from '@yestrading/shared';
import { isOnTick, positionSize, priceToTicks, ticksToPrice } from './price';

describe('ticks', () => {
  it('ida e volta preço <-> ticks', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.constantFrom(5, 1, 0.5, 0.25, 0.1, 0.01, 0.00001),
        (t, tick) => {
          expect(priceToTicks(ticksToPrice(t, tick), tick)).toBe(t);
        },
      ),
    );
  });

  it('isOnTick', () => {
    expect(isOnTick(130_005, 5)).toBe(true);
    expect(isOnTick(130_003, 5)).toBe(false);
    expect(isOnTick(5500.5, 0.5)).toBe(true);
    expect(isOnTick(50.01, 0.01)).toBe(true);
    expect(isOnTick(50.015, 0.01)).toBe(false);
  });
});

describe('tamanho da posição (exemplos do anexo de domínio)', () => {
  it('WIN: R$20.000, 1%, stop de 300 pts => 3 contratos', () => {
    const r = positionSize({
      capital: 20_000,
      riskFraction: 0.01,
      entry: 130_000,
      stop: 129_700,
      spec: getInstrument('WINSIM'),
    });
    expect(r.riskBudget).toBe(200);
    expect(r.riskPerUnit).toBeCloseTo(60, 10);
    expect(r.quantity).toBe(3);
  });

  it('WDO: R$20.000, 1%, stop de 10 pts => 2 contratos', () => {
    const r = positionSize({
      capital: 20_000,
      riskFraction: 0.01,
      entry: 5_500,
      stop: 5_490,
      spec: getInstrument('WDOSIM'),
    });
    expect(r.riskPerUnit).toBe(100);
    expect(r.quantity).toBe(2);
  });

  it('Ação: €10.000, 1%, entrada 50,00 e stop 48,50 => 66 ações', () => {
    const r = positionSize({
      capital: 10_000,
      riskFraction: 0.01,
      entry: 50,
      stop: 48.5,
      spec: getInstrument('LISSIM'),
    });
    expect(r.quantity).toBe(66);
    expect(r.actualRisk).toBeCloseTo(99, 10);
  });

  it('risco efetivo nunca excede o orçamento (propriedade)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 100, max: 1e7, noNaN: true }),
        fc.double({ min: 0.0001, max: 0.05, noNaN: true }),
        fc.double({ min: 0.01, max: 1000, noNaN: true }),
        (capital, risk, dist) => {
          const r = positionSize({
            capital,
            riskFraction: risk,
            entry: 1000,
            stop: 1000 - dist,
            spec: { pointValue: 1 },
          });
          expect(r.actualRisk).toBeLessThanOrEqual(r.riskBudget * (1 + 1e-9));
          expect(r.quantity).toBeGreaterThanOrEqual(0);
        },
      ),
    );
  });

  it('rejeita entradas inválidas', () => {
    const spec = { pointValue: 1 };
    expect(() =>
      positionSize({ capital: 0, riskFraction: 0.01, entry: 1, stop: 0, spec }),
    ).toThrow();
    expect(() =>
      positionSize({ capital: 1, riskFraction: 0.01, entry: 1, stop: 1, spec }),
    ).toThrow();
    expect(() => positionSize({ capital: 1, riskFraction: 2, entry: 1, stop: 0, spec })).toThrow();
  });
});
