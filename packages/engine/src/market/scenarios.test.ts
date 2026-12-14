import { describe, expect, it } from 'vitest';
import { VENUES, getInstrument } from '@yestrading/shared';
import { generateDay, type Scenario } from './generator';

const WIN = getInstrument('WINSIM');
const gen = (seed: string, s: Scenario) => generateDay(seed, WIN, VENUES.B3_WIN, s);
const SEEDS = Array.from({ length: 12 }, (_, i) => `cenario-${i}`);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('cenários prontos', () => {
  it('"auto" é o pregão padrão, idêntico ao gerado sem cenário', () => {
    const a = generateDay('x', WIN, VENUES.B3_WIN);
    const b = gen('x', 'auto');
    expect(Array.from(b.last)).toEqual(Array.from(a.last));
    expect(b.scenario).toBe('auto');
  });

  it('determinístico por seed e cenário', () => {
    for (const s of ['gap', 'flash_crash', 'low_liquidity'] as const)
      expect(Array.from(gen('d', s).last)).toEqual(Array.from(gen('d', s).last));
  });

  it('tendência de alta e de baixa: deslocamento médio do dia no sentido do cenário', () => {
    const move = (s: Scenario) =>
      mean(
        SEEDS.map((seed) => {
          const d = gen(seed, s);
          return Math.log(d.last[d.totalSteps - 1]! / d.last[0]!) / WIN.sim.dailyVol;
        }),
      );
    expect(move('trend_up')).toBeGreaterThan(0.3);
    expect(move('trend_down')).toBeLessThan(-0.3);
  });

  it('gap: abertura a mais de 1 σ diário do fechamento anterior', () => {
    for (const seed of SEEDS) {
      const d = gen(seed, 'gap');
      expect(Math.abs(Math.log(d.last[0]! / d.prevClose))).toBeGreaterThan(WIN.sim.dailyVol);
    }
  });

  it('flash crash: queda de mais de 1,5 σ diário em 5 minutos', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const d = gen(seed, 'flash_crash');
      let worst = 0;
      for (let s = 300; s < d.totalSteps; s += 30)
        worst = Math.min(worst, Math.log(d.last[s]! / d.last[s - 300]!));
      expect(worst).toBeLessThan(-1.5 * WIN.sim.dailyVol);
    }
  });

  it('baixa liquidez: menos volume, spread maior e livro mais raso', () => {
    const n = gen('liq', 'auto');
    const l = gen('liq', 'low_liquidity');
    const sum = (a: ArrayLike<number>) => Array.from(a).reduce((x, y) => x + y, 0);
    expect(sum(l.volume)).toBeLessThan(sum(n.volume) * 0.5);
    expect(sum(l.spread)).toBeGreaterThan(sum(n.spread) * 1.5);
    expect(l.depthPerLevel).toBeLessThan(n.depthPerLevel);
  });

  it('dia de notícia: todos os eventos com impacto alto', () => {
    const d = gen('news', 'news_day');
    expect(d.calendar.length).toBeGreaterThan(0);
    expect(d.calendar.every((e) => e.impact === 'high')).toBe(true);
  });
});
