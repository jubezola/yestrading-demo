import { describe, expect, it } from 'vitest';
import { computeMetrics, percentile, type MetricTrade } from './metrics';

/**
 * Dataset de aceite da Fase 2: 50 trades conhecidos.
 * Sequência: 5 perdas, 10 blocos "WWLL" e 5 ganhos ⇒ 25 ganhos e 25 perdas.
 * Ganho = +2R = +R$200; perda = −1R = −R$100; custo de R$2 por trade (bruto = líquido + custo).
 * Trades 0–24 no setup ORB, 25–49 no VWAP. Os 5 primeiros violaram o plano (evento) em "vingança".
 */
const SEQ = 'LLLLL' + 'WWLL'.repeat(10) + 'WWWWW';

function dataset(): MetricTrade[] {
  return [...SEQ].map((c, i) => {
    const win = c === 'W';
    const net = win ? 200_00 : -100_00;
    return {
      tradeId: `T${i + 1}`,
      symbol: 'WINSIM',
      openAt: Date.UTC(2026, 10, 2) + i * 3_600_000,
      durationSec: 120,
      exchangeHour: 9 + (i % 8) * 0.5,
      exchangeWeekday: (i % 5) + 1,
      grossAccountMinor: net + 2_00,
      costsAccountMinor: 2_00,
      netAccountMinor: net,
      r: win ? 2 : -1,
      maeR: win ? -0.3 : -1,
      mfeR: win ? 2.4 : 0.5,
      setupId: i < 25 ? 'orb' : 'vwap',
      emotion: i < 5 ? 'revenge' : 'calm',
      adherent: i >= 5,
      violations: i < 5 ? ['event_window'] : [],
    };
  });
}

describe('aceite da Fase 2: métricas exatas de um dataset de 50 trades', () => {
  const m = computeMetrics(dataset(), { startingEquityMinor: 10_000_00 });

  it('contagem, acerto e médias', () => {
    expect(m.n).toBe(50);
    expect(m.nWithR).toBe(50);
    expect([m.wins, m.losses, m.breakeven]).toEqual([25, 25, 0]);
    expect(m.winRate).toBe(0.5);
    expect(m.avgWinR).toBe(2);
    expect(m.avgLossR).toBe(1);
    expect(m.avgWinMinor).toBe(200_00);
    expect(m.avgLossMinor).toBe(100_00);
  });

  it('expectativa, profit factor e custos', () => {
    // 0,5 × 2R − 0,5 × 1R = +0,5R; em dinheiro: R$2.500 ÷ 50 = R$50
    expect(m.expectancyR).toBe(0.5);
    expect(m.expectancyMinor).toBe(50_00);
    expect(m.totalNetMinor).toBe(2_500_00);
    expect(m.profitFactor).toBe(2); // R$5.000 ÷ R$2.500
    expect(m.totalCostsMinor).toBe(100_00);
    expect(m.avgCostMinor).toBe(2_00);
    expect(m.totalGrossMinor).toBe(2_600_00);
    expect(m.costsPctOfGross).toBeCloseTo(100 / 2600, 12);
  });

  it('drawdown e sequências', () => {
    // pior trecho: as 5 perdas iniciais (−5R; R$10.000 → R$9.500 = −5%)
    expect(m.maxDrawdownR).toBe(5);
    expect(m.maxDrawdownPct).toBeCloseTo(0.05, 12);
    expect(m.longestLosingStreak).toBe(5);
    expect(m.longestWinningStreak).toBe(5);
    expect(m.equityCurve).toHaveLength(51);
    expect(m.equityCurve.at(-1)).toMatchObject({ equityMinor: 12_500_00, cumR: 25 });
  });

  it('significância: t = 7/3 e 37 trades para t≈2', () => {
    // desvio amostral = 1,5 × √(50/49); t = 0,5·√50 ÷ desvio = 7/3
    expect(m.significance.sdR).toBeCloseTo(1.5 * Math.sqrt(50 / 49), 12);
    expect(m.significance.t).toBeCloseTo(7 / 3, 12);
    expect(m.significance.tradesNeeded).toBe(37); // 36 × 50/49 = 36,73
    expect(m.significance.label).toBe('positive');
  });

  it('IC95% por bootstrap: determinístico e coerente com o IC normal (0,08 a 0,92)', () => {
    const [lo, hi] = m.ci95!;
    expect(lo).toBeGreaterThan(0);
    expect(lo).toBeLessThan(0.2);
    expect(hi).toBeGreaterThan(0.8);
    expect(hi).toBeLessThan(1);
    expect(computeMetrics(dataset(), { startingEquityMinor: 10_000_00 }).ci95).toEqual(m.ci95);
  });

  it('histograma de R', () => {
    expect(m.rHistogram.map((b) => [b.from, b.count])).toEqual([
      [-1, 25],
      [-0.5, 0],
      [0, 0],
      [0.5, 0],
      [1, 0],
      [1.5, 25],
    ]);
  });

  it('quebras por setup, aderência e emoção', () => {
    const orb = m.bySetup.find((g) => g.key === 'orb')!;
    const vwap = m.bySetup.find((g) => g.key === 'vwap')!;
    // ORB: 5 perdas + 5 blocos (10 ganhos, 10 perdas) ⇒ 10G/15P; VWAP: 15G/10P
    expect(orb).toMatchObject({ n: 25, winRate: 0.4, netMinor: 500_00 });
    expect(orb.expectancyR).toBeCloseTo(0.2, 12);
    expect(vwap).toMatchObject({ n: 25, winRate: 0.6, netMinor: 2_000_00 });
    expect(vwap.expectancyR).toBeCloseTo(0.8, 12);
    // custo da indisciplina: 5 trades fora do plano, todos perdas
    expect(m.discipline.violating).toMatchObject({
      n: 5,
      netMinor: -500_00,
      expectancyR: -1,
      winRate: 0,
    });
    expect(m.discipline.adherent).toMatchObject({ n: 45, netMinor: 3_000_00 });
    expect(m.discipline.adherent.expectancyR).toBeCloseTo(30 / 45, 12);
    expect(m.discipline.deltaExpectancyR).toBeCloseTo(30 / 45 + 1, 12);
    expect(m.violationCounts.event_window).toBe(5);
    expect(m.byEmotion.find((g) => g.key === 'revenge')).toMatchObject({ n: 5, netMinor: -500_00 });
    expect(m.byDuration).toEqual([expect.objectContaining({ key: '1to5', n: 50 })]);
  });

  it('mapa de calor e dispersão MAE × MFE', () => {
    expect(m.heatmap.reduce((a, c) => a + c.n, 0)).toBe(50);
    expect(m.maeMfe).toHaveLength(50);
    expect(m.byWeekday.map((g) => g.n)).toEqual([10, 10, 10, 10, 10]);
  });

  it('casos de borda', () => {
    const empty = computeMetrics([], { startingEquityMinor: 1_000_00 });
    expect(empty.n).toBe(0);
    expect(empty.ci95).toBeNull();
    expect(empty.significance.label).toBe('insufficient');
    const noStop = computeMetrics([{ ...dataset()[5]!, r: null }], {
      startingEquityMinor: 1_000_00,
    });
    expect(noStop.nWithR).toBe(0);
    expect(noStop.expectancyR).toBeNaN();
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5);
  });
});
