import { getInstrument } from '@yestrading/shared';
import type { MarketDay } from './market/generator';

export interface DayOptions {
  spread?: number;
  volume?: number;
  depth?: number;
  /** Lado agressor por passo; padrão: +1 subindo/igual, −1 caindo. */
  side?: number[];
}

/**
 * Pregão montado à mão para testes: `prices` em ticks, um por segundo.
 * Lado do agressor segue a direção do preço, então: subindo ⇒ ask = último; caindo ⇒ bid = último.
 */
export function makeDay(symbol: string, prices: number[], o: DayOptions = {}): MarketDay {
  const spec = getInstrument(symbol);
  const T = prices.length;
  const side = new Int8Array(T);
  for (let i = 0; i < T; i++) {
    const given = o.side?.[i];
    if (given !== undefined) side[i] = given;
    else side[i] = i > 0 && prices[i]! < prices[i - 1]! ? -1 : 1;
  }
  return {
    seed: 'test',
    symbol,
    tickSize: spec.tickSize,
    totalSteps: T,
    last: Int32Array.from(prices),
    volume: new Int32Array(T).fill(o.volume ?? 100),
    spread: new Uint16Array(T).fill(o.spread ?? 1),
    side,
    liquidity: new Float32Array(T).fill(1),
    regime: new Uint8Array(Math.ceil(T / 60)),
    depthPerLevel: o.depth ?? 1000,
    prevClose: prices[0]!,
    prevHigh: prices[0]!,
    prevLow: prices[0]!,
    calendar: [],
    scenario: 'auto',
    bookSalt: 1,
  };
}

/** Caminho linear de `from` até `to` em `steps` passos (inclusive). */
export function ramp(from: number, to: number, steps: number): number[] {
  return Array.from({ length: steps }, (_, i) =>
    Math.round(from + ((to - from) * i) / (steps - 1)),
  );
}
