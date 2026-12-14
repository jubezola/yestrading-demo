import { hashNormal } from '../hash';
import type { MarketDay } from './generator';

export interface BookLevel {
  /** Preço em ticks. */
  price: number;
  size: number;
}

export interface Book {
  bid: number;
  ask: number;
  bids: BookLevel[];
  asks: BookLevel[];
}

export const BOOK_LEVELS = 10;

/** Melhor bid/ask no passo: o último negócio ocorreu no lado agressor. */
export function quoteAt(day: MarketDay, step: number): { bid: number; ask: number } {
  const last = day.last[step] ?? 1;
  const sp = day.spread[step] ?? 1;
  if ((day.side[step] ?? 1) > 0) return { ask: last, bid: Math.max(1, last - sp) };
  return { bid: last, ask: last + sp };
}

/**
 * Livro L2 sintético no passo. Profundidade cresce com a distância ao topo e cai com spread largo,
 * notícia e baixa liquidez. Ordens do usuário não consomem o livro sintético (somos pequenos).
 */
export function bookAt(day: MarketDay, step: number, levels = BOOK_LEVELS): Book {
  const { bid, ask } = quoteAt(day, step);
  const depth = day.depthPerLevel * (day.liquidity[step] ?? 1);
  const size = (side: number, i: number) =>
    Math.max(
      1,
      Math.round(
        depth * (0.6 + 0.12 * i) * Math.exp(0.5 * hashNormal(day.bookSalt, step, side, i) - 0.125),
      ),
    );
  const bids: BookLevel[] = [];
  const asks: BookLevel[] = [];
  for (let i = 0; i < levels; i++) {
    if (bid - i >= 1) bids.push({ price: bid - i, size: size(0, i) });
    asks.push({ price: ask + i, size: size(1, i) });
  }
  return { bid, ask, bids, asks };
}
