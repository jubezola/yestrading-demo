import type { StrategyParams } from '../config';

/** Vela fechada. `t` é a abertura em epoch ms (UTC). */
export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  /** Chegou tarde (modo ao vivo): não se decide com ela. */
  late?: boolean;
}

/** Folga só para o erro de ponto flutuante nos limites exatos. */
export const EPS = 1e-8;
export const gte = (a: number, b: number) => a >= b - EPS;
export const lte = (a: number, b: number) => a <= b + EPS;

export const body = (c: Candle) => Math.abs(c.c - c.o);
export const range = (c: Candle) => c.h - c.l;
export const upperWick = (c: Candle) => c.h - Math.max(c.o, c.c);
export const lowerWick = (c: Candle) => Math.min(c.o, c.c) - c.l;

/**
 * Espelho do gráfico (preços negados). Toda a lógica é escrita para a compra; a venda é a mesma
 * lógica sobre as velas espelhadas, o que garante a simetria.
 */
export function mirror(c: Candle): Candle {
  return { ...c, o: -c.o, h: -c.l, l: -c.h, c: -c.c };
}

export function isStrongBull(c: Candle, atr: number, p: StrategyParams): boolean {
  return (
    range(c) > 0 &&
    c.c > c.o &&
    gte(body(c), p.strongBodyPct * range(c)) &&
    gte(range(c), p.strongRangeAtr * atr)
  );
}

/** Martelo. A Estrela Cadente é `isHammer(mirror(c))`. */
export function isHammer(c: Candle, p: StrategyParams): boolean {
  return (
    range(c) > 0 &&
    gte(lowerWick(c), p.hammerWickBody * body(c)) &&
    lte(upperWick(c), p.hammerOppositeWickPct * range(c)) &&
    gte(body(c), p.hammerMinBodyPct * range(c))
  );
}

/** Engolfo de alta. O de baixa é o mesmo teste sobre as velas espelhadas. */
export function isBullEngulfing(prev: Candle, c: Candle): boolean {
  return (
    range(c) > 0 &&
    range(prev) > 0 &&
    prev.c < prev.o &&
    c.c > c.o &&
    lte(c.o, prev.c) &&
    gte(c.c, prev.o) &&
    body(c) > body(prev) + EPS
  );
}
