import { gte, type Candle } from './candles';

export interface Pivot {
  /** Índice da vela do pivô. */
  i: number;
  /** Índice da vela em cujo fecho o pivô passou a existir. */
  at: number;
  price: number;
}

/** Pivô na vela `j`, que só se sabe depois de fecharem as `wing` velas seguintes. */
export function pivotAt(
  candles: readonly Candle[],
  j: number,
  wing: number,
): { top: boolean; bottom: boolean } {
  if (j < wing || j + wing >= candles.length) return { top: false, bottom: false };
  const x = candles[j]!;
  let top = true;
  let bottom = true;
  for (let k = j - wing; k <= j + wing; k++) {
    if (k === j) continue;
    const y = candles[k]!;
    if (!(x.h > y.h)) top = false;
    if (!(x.l < y.l)) bottom = false;
  }
  return { top, bottom };
}

export type Trend = 'ALTA' | 'BAIXA' | 'LATERAL';

/** Leitura crua pelos 2 últimos topos e fundos confirmados. */
export function trendFromPivots(
  tops: readonly Pivot[],
  bottoms: readonly Pivot[],
  minDiff: number,
): Trend {
  const [t1, t2] = tops.slice(-2);
  const [b1, b2] = bottoms.slice(-2);
  if (!t1 || !t2 || !b1 || !b2) return 'LATERAL';
  if (gte(t2.price - t1.price, minDiff) && gte(b2.price - b1.price, minDiff)) return 'ALTA';
  if (gte(t1.price - t2.price, minDiff) && gte(b1.price - b2.price, minDiff)) return 'BAIXA';
  return 'LATERAL';
}

/**
 * Estrutura com CHOCH: um fecho (não um pavio) abaixo do último fundo numa ALTA, ou acima do
 * último topo numa BAIXA, leva a LATERAL até se confirmar um pivô novo do lado que foi rompido.
 */
export class Structure {
  trend: Trend = 'LATERAL';
  private waiting: { side: 'top' | 'bottom'; since: number } | null = null;

  /**
   * Atualiza no fecho da vela `i`. `known` são os pivôs confirmados antes dela; `tops` e
   * `bottoms` já incluem os confirmados neste fecho. Devolve se houve CHOCH.
   */
  update(
    i: number,
    close: number,
    known: { lastTop: Pivot | undefined; lastBottom: Pivot | undefined },
    tops: readonly Pivot[],
    bottoms: readonly Pivot[],
    minDiff: number,
  ): { choch: boolean } {
    if (this.trend === 'ALTA' && known.lastBottom && close < known.lastBottom.price) {
      this.trend = 'LATERAL';
      this.waiting = { side: 'bottom', since: i };
      return { choch: true };
    }
    if (this.trend === 'BAIXA' && known.lastTop && close > known.lastTop.price) {
      this.trend = 'LATERAL';
      this.waiting = { side: 'top', since: i };
      return { choch: true };
    }
    if (this.waiting) {
      const list = this.waiting.side === 'top' ? tops : bottoms;
      if ((list.at(-1)?.at ?? -1) <= this.waiting.since) return { choch: false };
      this.waiting = null;
    }
    this.trend = trendFromPivots(tops, bottoms, minDiff);
    return { choch: false };
  }
}
