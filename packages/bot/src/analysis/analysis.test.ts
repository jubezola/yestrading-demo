import { atr } from '@yestrading/engine';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../config';
import { breakout, candle, Chart, hammerPullback, randomWalk, uptrend } from '../test-utils';
import { isBullEngulfing, isHammer, isStrongBull, mirror } from './candles';
import { Analyzer } from './pullback';
import { pivotAt } from './structure';
import { buildZones } from './zones';

const p = DEFAULT_CONFIG.strategy;

describe('padrões de vela: positivo, negativo e limite exato', () => {
  it('força de alta', () => {
    expect(isStrongBull(candle(100, 110, 100, 109), 5, p)).toBe(true);
    expect(isStrongBull(candle(109, 110, 100, 100), 5, p)).toBe(false); // de baixa
    // corpo = 70% da amplitude e amplitude = 1,2 ATR
    expect(isStrongBull(candle(101, 110, 100, 108), 10 / 1.2, p)).toBe(true);
    expect(isStrongBull(candle(101, 110, 100, 107.9), 5, p)).toBe(false);
    expect(isStrongBull(candle(101, 110, 100, 108), 8.4, p)).toBe(false);
  });

  it('martelo e estrela cadente', () => {
    expect(isHammer(candle(108, 110, 100, 109.5), p)).toBe(true);
    expect(isHammer(candle(102, 110, 100, 103), p)).toBe(false);
    // pavio inferior = 2×corpo, pavio superior = 15%
    expect(isHammer(candle(106, 110, 100, 108.5), { ...p, hammerWickBody: 2.4 })).toBe(true);
    expect(isHammer(candle(104, 110, 100, 108.5), p)).toBe(false); // pavio < 2×corpo
    expect(isHammer(candle(108, 110, 100, 108.5), p)).toBe(true); // corpo = 5% exatos
    expect(isHammer(candle(108, 110, 100, 108.4), p)).toBe(false);
    const star = candle(102, 110, 100, 100.5);
    expect(isHammer(mirror(star), p)).toBe(true);
    expect(isHammer(star, p)).toBe(false);
    expect(isHammer(candle(100, 100, 100, 100), p)).toBe(false); // amplitude zero
  });

  it('engolfo de alta e de baixa', () => {
    const prev = candle(105, 106, 100, 101);
    expect(isBullEngulfing(prev, candle(100, 108, 99, 107))).toBe(true);
    expect(isBullEngulfing(prev, candle(102, 108, 99, 107))).toBe(false); // abre acima do fecho
    // abre e fecha exatamente nos limites, mas o corpo tem de ser MAIOR
    expect(isBullEngulfing(prev, candle(101, 108, 99, 105.1))).toBe(true);
    expect(isBullEngulfing(prev, candle(101, 108, 99, 105))).toBe(false);
    const bearPrev = candle(101, 106, 100, 105);
    const bear = candle(106, 107, 99, 100);
    expect(isBullEngulfing(mirror(bearPrev), mirror(bear))).toBe(true);
    expect(isBullEngulfing(bearPrev, bear)).toBe(false);
  });
});

describe('pivôs, zonas e ATR', () => {
  it('um pivô só existe depois de fecharem as 2 velas seguintes', () => {
    const ch = new Chart(10).to(11).to(12).to(15, 0.5).to(13);
    expect(pivotAt(ch.candles, 2, 2).top).toBe(false);
    ch.to(12);
    expect(pivotAt(ch.candles, 2, 2).top).toBe(true);

    const a = new Analyzer(p);
    const before = ch.candles.slice(0, 4).map((c) => a.step(c));
    expect(before).toHaveLength(4);
    expect(a.tops).toHaveLength(0);
    a.step(ch.candles[4]!);
    expect(a.tops).toEqual([{ i: 2, at: 4, price: 15.5 }]);
  });

  it('agrupa pivôs próximos e respeita a largura máxima', () => {
    expect(buildZones([10, 10.4, 20], 1, p)).toEqual([{ lo: 10, hi: 10.4, touches: 2 }]);
    // 10 → 10,75 é o máximo; o terceiro já fica fora
    expect(buildZones([10, 10.4, 10.75, 10.8], 1, p)[0]).toEqual({
      lo: 10,
      hi: 10.75,
      touches: 3,
    });
    expect(buildZones([10, 11], 1, p)).toEqual([]);
  });

  it('o ATR incremental é igual ao do motor', () => {
    const candles = randomWalk('atr', 100);
    const a = new Analyzer(p);
    const mine = candles.map((c) => a.step(c).atr ?? NaN);
    atr(candles, 14).forEach((x, i) => {
      if (Number.isNaN(x)) expect(mine[i]).toBeNaN();
      else expect(mine[i]).toBeCloseTo(x, 8);
    });
  });
});

/** Alimenta o analisador e devolve os passos das velas acrescentadas depois do cenário base. */
function run(build: (ch: Chart) => void) {
  const ch = uptrend();
  const base = ch.candles.length;
  build(ch);
  const a = new Analyzer(p);
  const steps = ch.candles.map((c) => a.step(c));
  return { a, steps: steps.slice(base), baseline: steps[base - 1]! };
}

describe('máquina de estados do pullback', () => {
  it('A_PROCURAR → ROMPIDA → PULLBACK → gatilho', () => {
    const { steps, baseline } = run((ch) => hammerPullback(breakout(ch)));
    expect(baseline.trend).toBe('ALTA');
    expect(baseline.state).toBe('A_PROCURAR');
    expect(steps.map((s) => s.state)).toEqual(['ROMPIDA', 'ROMPIDA', 'ROMPIDA', 'A_PROCURAR']);
    const signal = steps.at(-1)!.signal!;
    expect(signal.pattern).toBe('martelo');
    expect(signal.zone).toMatchObject({ lo: 110.5, hi: 110.8 });
    expect(signal.stop).toBeCloseTo(110.3 - 0.1 * signal.atr, 8);
  });

  it('fica em PULLBACK enquanto toca na zona sem gatilho', () => {
    const { steps } = run((ch) => breakout(ch).to(112.4).to(111.5).to(111, 0.2, 0.5));
    expect(steps.at(-1)!.state).toBe('PULLBACK');
  });

  const cancelled = (build: (ch: Chart) => void) => {
    const { steps } = run(build);
    const note = steps.flatMap((s) => s.notes).find((x) => x.startsWith('anulado'));
    expect(steps.every((s) => !s.signal)).toBe(true);
    expect(steps.at(-1)!.state).toBe('A_PROCURAR');
    return note;
  };

  it('um toque logo na primeira vela não conta como regresso', () => {
    const { steps } = run((ch) => breakout(ch).add(113.3, 113.4, 110.7, 112.9));
    expect(steps.at(-1)!.state).toBe('ROMPIDA');
  });

  it('anula: fecho abaixo da zona', () => {
    expect(cancelled((ch) => breakout(ch).to(112).to(110))).toContain('fecho abaixo da zona');
  });

  it('anula: 10 velas sem toque', () => {
    expect(
      cancelled((ch) => {
        breakout(ch);
        for (let i = 0; i < 10; i++) ch.to(i % 2 ? 113.3 : 113.5);
      }),
    ).toContain('sem toque em 10 velas');
  });

  it('anula: regresso com velas grandes', () => {
    expect(
      cancelled((ch) => breakout(ch).add(113.3, 113.4, 110.9, 111).to(113.2).to(110.7)),
    ).toContain('velas grandes');
  });

  it('anula: CHOCH', () => {
    expect(cancelled((ch) => breakout(ch).to(106))).toContain('CHOCH');
  });

  it('anula: 10 velas sem voltar a tocar, já em pullback', () => {
    expect(
      cancelled((ch) => {
        breakout(ch).to(112.4).to(111.5).to(111, 0.2, 0.5);
        ch.add(111, 111.4, 110.9, 111.2); // acima da zona (110,8) e sem engolfar
        for (let i = 0; i < 9; i++) ch.to(i % 2 ? 112 : 112.2);
      }),
    ).toContain('10 velas sem toque');
  });
});

describe('estrutura', () => {
  it('CHOCH conta pelo fecho, não pelo pavio', () => {
    const wick = run((ch) => ch.add(109.3, 109.5, 105, 109));
    expect(wick.steps[0]!).toMatchObject({ choch: false, trend: 'ALTA' });
    const close = run((ch) => ch.to(106));
    expect(close.steps[0]!).toMatchObject({ choch: true, trend: 'LATERAL' });
  });

  it('depois do CHOCH fica LATERAL até haver um fundo novo', () => {
    const { steps } = run((ch) => ch.to(106).to(108).to(109));
    expect(steps.map((s) => s.trend)).toEqual(['LATERAL', 'LATERAL', 'LATERAL']);
  });
});
