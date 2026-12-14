import { createRng } from '@yestrading/engine';
import { configSchema, type BotConfig } from './config';
import type { Candle } from './analysis/candles';

export const M15 = 900_000;
export const T0 = Date.parse('2026-01-05T00:00:00Z');

export const FREE = { feePct: 0, spreadPct: 0, slippagePct: 0 };

export function config(over: Record<string, unknown> = {}): BotConfig {
  return configSchema.parse(over);
}

export const candle = (o: number, h: number, l: number, c: number, i = 0): Candle => ({
  t: T0 + i * M15,
  o,
  h,
  l,
  c,
  v: 1,
});

/** Constrói velas em sequência; cada vela abre no fecho anterior. */
export class Chart {
  readonly candles: Candle[] = [];
  private close: number;

  constructor(start: number) {
    this.close = start;
  }

  add(o: number, h: number, l: number, c: number): this {
    this.candles.push(candle(o, h, l, c, this.candles.length));
    this.close = c;
    return this;
  }

  /** Uma vela até `c`, com pavios `up` e `down`. */
  to(c: number, up = 0.2, down = 0.2): this {
    const o = this.close;
    return this.add(o, Math.max(o, c) + up, Math.min(o, c) - down, c);
  }
}

/**
 * Tendência de alta com uma resistência de 2 toques (110,5 a 110,8), pronta a ser rompida.
 * As velas de viragem têm um pavio maior para o pivô ser estrito.
 */
export function uptrend(): Chart {
  const ch = new Chart(105);
  for (let i = 0; i < 16; i++) ch.to(105);
  ch.to(106).to(107).to(108, 0.5);
  ch.to(107).to(106).to(105).to(104, 0.2, 0.5);
  ch.to(105).to(106).to(107).to(108).to(109).to(110, 0.5);
  ch.to(109).to(108).to(107).to(106).to(105, 0.2, 0.5);
  ch.to(106).to(107).to(108).to(109).to(110.3, 0.5);
  ch.to(109.3).to(108.3).to(107.3, 0.2, 0.5);
  return ch.to(108.3).to(109.3);
}

/** Vela de força que rompe a resistência. */
export const breakout = (ch: Chart) => ch.add(109.3, 113.4, 109.2, 113.3);

/** Regresso calmo e martelo na zona. */
export const hammerPullback = (ch: Chart) =>
  ch.to(112.4).to(111.5).add(111.5, 111.75, 110.3, 111.7);

/** Passeio aleatório com seed, em preços inteiros. */
export function randomWalk(seed: string, count: number, start = 10_000): Candle[] {
  const rng = createRng(seed);
  const out: Candle[] = [];
  let close = start;
  let drift = 0;
  for (let i = 0; i < count; i++) {
    if (i % 120 === 0) drift = rng.normal() * 3;
    const o = close;
    const jump = rng.next() < 0.04 ? 3 : 1;
    const c = Math.max(100, Math.round(o + drift + rng.normal() * 12 * jump));
    const h = Math.max(o, c) + Math.round(Math.abs(rng.normal()) * 7);
    const l = Math.min(o, c) - Math.round(Math.abs(rng.normal()) * 7);
    out.push(candle(o, h, l, c, i));
    close = c;
  }
  return out;
}
