import { MAX_RISK_PCT, type BotConfig } from '../config';

export type Direction = 'compra' | 'venda';
export type Market = BotConfig['market'];

/** Preço executado: metade do spread e o deslizamento sempre contra nós. */
export function fillPrice(price: number, side: 'buy' | 'sell', m: Market): number {
  const adverse = m.spreadPct / 2 + m.slippagePct;
  return side === 'buy' ? price * (1 + adverse) : price * (1 - adverse);
}

export interface TradePlan {
  direction: Direction;
  /** Preço de referência da entrada (abertura da vela) e o executado, já com custos de preço. */
  entryRef: number;
  entry: number;
  stop: number;
  target: number;
  /** Perda líquida por unidade se o stop for executado no preço do stop. */
  lossPerUnit: number;
  /** Custo total (ida e volta) por unidade, e a sua fração da distância até o stop. */
  costPerUnit: number;
  costRiskPct: number;
}

/**
 * Entrada, stop e alvo com custos. O alvo é no mínimo `minNetRR` vezes a distância ao stop e é
 * afastado até o ganho LÍQUIDO valer `minNetRR` vezes a perda líquida.
 */
export function planTrade(
  direction: Direction,
  entryRef: number,
  stop: number,
  minNetRR: number,
  m: Market,
): TradePlan | null {
  const d = direction === 'compra' ? 1 : -1;
  const distance = (entryRef - stop) * d;
  if (!(distance > 0)) return null;
  const entry = fillPrice(entryRef, d > 0 ? 'buy' : 'sell', m);
  const stopFill = fillPrice(stop, d > 0 ? 'sell' : 'buy', m);
  const loss = (entry - stopFill) * d + m.feePct * (entry + stopFill);
  const adverse = m.spreadPct / 2 + m.slippagePct;
  const net =
    d > 0
      ? (minNetRR * loss + entry * (1 + m.feePct)) / ((1 - adverse) * (1 - m.feePct))
      : (entry * (1 - m.feePct) - minNetRR * loss) / ((1 + adverse) * (1 + m.feePct));
  const gross = entryRef + d * minNetRR * distance;
  const target = d > 0 ? Math.max(net, gross) : Math.min(net, gross);
  return {
    direction,
    entryRef,
    entry,
    stop,
    target,
    lossPerUnit: loss * m.pointValue,
    costPerUnit: (loss - distance) * m.pointValue,
    costRiskPct: (loss - distance) / distance,
  };
}

/** Arredonda sempre para baixo ao passo mínimo (a folga é só para o ponto flutuante). */
export function floorToStep(qty: number, step: number): number {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9));
  return Number((Math.floor(qty / step + 1e-9) * step).toFixed(decimals));
}

export type Size =
  | { ok: true; qty: number; riskValue: number; limitedByLeverage: boolean }
  | { ok: false; reason: string };

export function positionSize(args: {
  capital: number;
  riskPct: number;
  lossPerUnit: number;
  entry: number;
  maxLeverage: number;
  market: Market;
}): Size {
  const { capital, riskPct, lossPerUnit, entry, maxLeverage, market: m } = args;
  if (riskPct > MAX_RISK_PCT) return { ok: false, reason: 'risco acima de 2% é recusado' };
  if (!(capital > 0) || !(lossPerUnit > 0)) return { ok: false, reason: 'sem capital ou sem stop' };
  const byRisk = (capital * riskPct) / lossPerUnit;
  const byLeverage = (capital * maxLeverage) / (entry * m.pointValue);
  const qty = floorToStep(Math.min(byRisk, byLeverage), m.qtyStep);
  if (qty < m.minQty || qty * entry * m.pointValue < m.minNotional)
    return { ok: false, reason: 'tamanho abaixo do mínimo' };
  return { ok: true, qty, riskValue: qty * lossPerUnit, limitedByLeverage: byLeverage < byRisk };
}
