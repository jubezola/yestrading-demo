import {
  SimSession,
  type LoggedCommand,
  type MarketDay,
  type Order,
  type SessionConfig,
} from '@yestrading/engine';

const STOP_TYPES = new Set(['stop', 'stop_limit', 'trailing_stop']);
const ACTIVE = new Set(['held', 'working', 'triggered']);

/** Mudança no stop de proteção de um trade aberto, feita por comando do usuário. */
export interface StopChange {
  step: number;
  /** Stop efetivo antes e depois, em ticks (null = sem stop). */
  from: number | null;
  to: number | null;
  /** Afastou o stop da entrada (aumentou o risco). */
  away: boolean;
  removed: boolean;
}

/** Aumento de posição dentro do trade. */
export interface AddFill {
  step: number;
  qty: number;
  /** Preço em ticks. */
  price: number;
  /** Adicionou com o trade no prejuízo (preço médio em perdedor). */
  underwater: boolean;
}

export interface TradeTrace {
  tradeId: string;
  stopChanges: StopChange[];
  adds: AddFill[];
  firstQty: number;
  /** Tipo da ordem que abriu o trade (market, limit, stop…), para os drills. */
  entryOrderType: string | null;
}

export interface SessionTrace {
  sim: SimSession;
  trades: Map<string, TradeTrace>;
}

/** Stop de proteção efetivo: o mais próximo do preço entre as ordens stop ativas que reduzem. */
function protectiveStop(sim: SimSession): number | null {
  const pos = sim.snapshot().position;
  if (!pos || pos.qty === 0) return null;
  const exitSide = pos.qty > 0 ? 'sell' : 'buy';
  const stops = [...sim.orders.values()]
    .filter((o: Order) => ACTIVE.has(o.status) && STOP_TYPES.has(o.type) && o.side === exitSide)
    .flatMap((o) => (o.stop === undefined ? [] : [o.stop]));
  if (!stops.length) return null;
  return pos.qty > 0 ? Math.max(...stops) : Math.min(...stops);
}

/**
 * Reconstrói a sessão pelo log (mesma regra de `SimSession.replay`) e registra, por trade,
 * as mudanças de stop feitas pelo usuário e os aumentos de posição.
 */
export function traceSession(
  config: SessionConfig,
  log: readonly LoggedCommand[],
  toStep: number,
  opts: { day?: MarketDay } = {},
): SessionTrace {
  const sim = new SimSession(config, opts);
  const traces = new Map<string, TradeTrace>();
  const traceOf = (id: string) => {
    let t = traces.get(id);
    if (!t) {
      t = { tradeId: id, stopChanges: [], adds: [], firstQty: 0, entryOrderType: null };
      traces.set(id, t);
    }
    return t;
  };
  let i = 0;
  while (true) {
    while (i < log.length && log[i]!.step === sim.step) {
      const cmd = log[i++]!.cmd;
      const before = sim.currentTrade();
      const stopBefore = before ? protectiveStop(sim) : null;
      sim.apply(cmd);
      const after = sim.currentTrade();
      if (
        before &&
        after &&
        before.id === after.id &&
        cmd.type !== 'flatten' &&
        stopBefore !== null
      ) {
        const stopAfter = protectiveStop(sim);
        if (stopAfter !== stopBefore) {
          const long = after.direction === 'long';
          const away =
            stopAfter === null || (long ? stopAfter < stopBefore : stopAfter > stopBefore);
          traceOf(after.id).stopChanges.push({
            step: sim.step,
            from: stopBefore,
            to: stopAfter,
            away,
            removed: stopAfter === null,
          });
        }
      }
    }
    if (sim.step >= toStep || sim.status === 'ended') break;
    sim.advance(1);
  }
  sim.drainEvents();

  // aumentos de posição: execuções do lado da entrada depois da primeira
  const open = sim.currentTrade();
  for (const trade of open ? [...sim.trades, open] : sim.trades) {
    const t = traceOf(trade.id);
    const entrySide = trade.direction === 'long' ? 'buy' : 'sell';
    const fills = sim.fills.filter((f) => f.tradeId === trade.id);
    const firstOrder = fills[0]?.orderId ?? null;
    t.entryOrderType = firstOrder ? (sim.orders.get(firstOrder)?.type ?? null) : null;
    let qty = 0;
    let cost = 0;
    for (const f of fills) {
      if (f.side !== entrySide) continue;
      // execuções parciais da ordem que abriu o trade não são aumento de posição
      if (qty === 0 || f.orderId === firstOrder) t.firstQty += f.qty;
      else {
        const avg = cost / qty;
        const underwater = trade.direction === 'long' ? f.price < avg : f.price > avg;
        t.adds.push({ step: f.step, qty: f.qty, price: f.price, underwater });
      }
      qty += f.qty;
      cost += f.qty * f.price;
    }
  }
  return { sim, trades: traces };
}
