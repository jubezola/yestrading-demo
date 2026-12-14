import { describe, expect, it } from 'vitest';
import { atr, bollinger, ema, macd, relativeVolume, rsi, sma, vwap } from './indicators';

describe('indicadores contra valores de referência', () => {
  it('SMA e EMA (cálculo à mão)', () => {
    const v = [1, 2, 3, 4, 5, 6];
    expect(sma(v, 3)).toEqual([NaN, NaN, 2, 3, 4, 5]);
    // EMA(3): semente = SMA = 2; k = 0,5 ⇒ 3; 4; 5
    expect(ema(v, 3)).toEqual([NaN, NaN, 2, 3, 4, 5]);
    const e = ema([10, 11, 12, 10, 9], 2); // k = 2/3; semente 10,5
    expect(e[1]).toBeCloseTo(10.5);
    expect(e[2]).toBeCloseTo(12 * (2 / 3) + 10.5 / 3);
  });

  it('RSI(14) de Wilder: exemplo clássico (StockCharts)', () => {
    const closes = [
      44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61,
      46.28, 46.28, 46.0, 46.03, 46.41, 46.22, 45.64,
    ];
    const r = rsi(closes, 14);
    // A tabela do StockCharts arredonda as médias intermediárias, por isso difere em até ~0,1
    // do cálculo exato. O primeiro ponto exato (sem arredondar) é 70,464.
    expect(r[14]).toBeCloseTo(70.464, 3);
    for (const [i, ref] of [
      [15, 66.32],
      [16, 66.55],
      [17, 69.41],
      [18, 66.36],
      [19, 57.97],
    ] as const) {
      expect(Math.abs(r[i]! - ref)).toBeLessThan(0.15);
    }
  });

  it('ATR de Wilder (cálculo à mão)', () => {
    const bars = [
      { h: 10, l: 8, c: 9 },
      { h: 11, l: 9, c: 10 }, // TR 2
      { h: 13, l: 10, c: 12 }, // TR 3
      { h: 12, l: 7, c: 8 }, // TR 5
    ];
    const a = atr(bars, 3);
    expect(a[2]).toBeCloseTo((2 + 2 + 3) / 3);
    expect(a[3]).toBeCloseTo(((7 / 3) * 2 + 5) / 3);
  });

  it('Bollinger(3, 2) com desvio populacional', () => {
    const b = bollinger([2, 4, 6], 3, 2);
    const sd = Math.sqrt((4 + 0 + 4) / 3);
    expect(b.middle[2]).toBe(4);
    expect(b.upper[2]).toBeCloseTo(4 + 2 * sd);
    expect(b.lower[2]).toBeCloseTo(4 - 2 * sd);
  });

  it('VWAP ponderada pelo preço típico', () => {
    const w = vwap([
      { h: 12, l: 8, c: 10, v: 100 },
      { h: 22, l: 18, c: 20, v: 300 },
    ]);
    expect(w.vwap[0]).toBe(10);
    expect(w.vwap[1]).toBeCloseTo((10 * 100 + 20 * 300) / 400);
    expect(w.upper1[1]!).toBeGreaterThan(w.vwap[1]!);
  });

  it('MACD = EMA12 − EMA26, sinal = EMA9 do MACD', () => {
    const closes = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 5) * 5 + i * 0.1);
    const m = macd(closes);
    expect(m.macd[24]).toBeNaN();
    expect(m.macd[25]).toBeCloseTo(ema(closes, 12)[25]! - ema(closes, 26)[25]!, 10);
    expect(m.signal[33]).toBeCloseTo(ema(m.macd.slice(25), 9)[8]!, 10);
    expect(m.histogram[40]).toBeCloseTo(m.macd[40]! - m.signal[40]!, 10);
  });

  it('volume relativo', () => {
    const r = relativeVolume([10, 10, 10, 30], 3);
    expect(r[3]).toBe(3);
  });
});
