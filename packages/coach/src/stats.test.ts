import { describe, expect, it } from 'vitest';
import {
  breakEvenWinRate,
  consecutiveLossesDrawdown,
  drawdownRecovery,
  expectancyFromRates,
  profitFactor,
  significance,
  tradesNeededForT2,
} from './stats';

describe('fórmulas do anexo de domínio', () => {
  it('expectativa: 0,40 × 2R − 0,60 × 1R = +0,2R', () => {
    expect(expectancyFromRates(0.4, 2, 1)).toBeCloseTo(0.2, 12);
  });

  it('acerto de equilíbrio: 50% / 33% / 25% / 9%', () => {
    expect(breakEvenWinRate(1)).toBeCloseTo(0.5);
    expect(breakEvenWinRate(2)).toBeCloseTo(1 / 3);
    expect(breakEvenWinRate(3)).toBeCloseTo(0.25);
    expect(breakEvenWinRate(10)).toBeCloseTo(0.0909, 3);
  });

  it('recuperação de drawdown', () => {
    expect(drawdownRecovery(-0.1)).toBeCloseTo(0.111, 3);
    expect(drawdownRecovery(-0.2)).toBeCloseTo(0.25, 10);
    expect(drawdownRecovery(-0.3)).toBeCloseTo(0.429, 3);
    expect(drawdownRecovery(-0.5)).toBeCloseTo(1, 10);
    expect(drawdownRecovery(-0.75)).toBeCloseTo(3, 10);
  });

  it('10 perdas seguidas: 1% ≈ −9,6%; 5% ≈ −40%', () => {
    expect(consecutiveLossesDrawdown(10, 0.01)).toBeCloseTo(-0.096, 3);
    expect(consecutiveLossesDrawdown(10, 0.05)).toBeCloseTo(-0.401, 3);
  });

  it('trades para t≈2: 0,1R com desvio 1,2R => 576; 0,2R => 144', () => {
    expect(tradesNeededForT2(0.1, 1.2)).toBe(576);
    expect(tradesNeededForT2(0.2, 1.2)).toBe(144);
  });

  it('profit factor', () => {
    expect(profitFactor([2, -1, 2, -1, -1])).toBeCloseTo(4 / 3);
    expect(profitFactor([1, 2])).toBe(Infinity);
  });
});

describe('significância', () => {
  it('amostra pequena => "ainda não dá para saber"', () => {
    expect(significance([1, -1, 2]).label).toBe('insufficient');
    expect(significance([]).label).toBe('insufficient');
  });

  it('t = média ÷ desvio × √n', () => {
    const rs = [2, -1, 2, -1, 2, -1, 2, -1, 2, -1];
    const s = significance(rs);
    expect(s.meanR).toBeCloseTo(0.5);
    expect(s.t).toBeCloseTo((0.5 / s.sdR) * Math.sqrt(10), 12);
  });
});

describe('amostra mínima', () => {
  it('com menos de 30 trades nunca afirma vantagem nem desvantagem', () => {
    const s = significance([-1, -1.2, -0.9, -1.1]);
    expect(Math.abs(s.t)).toBeGreaterThan(2);
    expect(s.label).toBe('insufficient');
  });
});
