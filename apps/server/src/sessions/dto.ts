import {
  ticksToPriceFor,
  type BarDto,
  type HistoryDto,
  type FillDto,
  type InstrumentSpec,
  type MarketDto,
  type OrderDto,
  type PositionDto,
  type SessionEventDto,
  type TradeDto,
} from '@yestrading/shared';
import {
  REJECT_MESSAGES,
  bookAt,
  type Bar,
  type MarketHistory,
  type EngineEvent,
  type Fill,
  type Order,
  type PositionView,
  type SimSession,
  type Trade,
} from '@yestrading/engine';

type PriceSpec = Pick<InstrumentSpec, 'tickSize' | 'priceDecimals'>;

const px = (ticks: number, spec: PriceSpec) => ticksToPriceFor(ticks, spec);
/** Preço médio pode ser fracionário em ticks: arredonda à precisão do instrumento + 2 casas. */
const avgPx = (ticks: number, spec: PriceSpec) =>
  Number((ticks * spec.tickSize).toFixed(spec.priceDecimals + 2));
const pts = (ticks: number, spec: PriceSpec) =>
  Number((ticks * spec.tickSize).toFixed(spec.priceDecimals + 2));

export function orderToDto(o: Order, spec: PriceSpec): OrderDto {
  return {
    id: o.id,
    side: o.side,
    type: o.type,
    qty: o.qty,
    filled: o.filled,
    ...(o.limit !== undefined ? { limit: px(o.limit, spec) } : {}),
    ...(o.stop !== undefined ? { stop: px(o.stop, spec) } : {}),
    tif: o.tif,
    status: o.status,
    role: o.role,
    ...(o.bracketId ? { bracketId: o.bracketId } : {}),
    ...(o.ocoGroup ? { ocoGroup: o.ocoGroup } : {}),
    reduceOnly: o.reduceOnly,
    avgFill: o.avgFill !== null ? avgPx(o.avgFill, spec) : null,
    createdStep: o.createdStep,
  };
}

export function fillToDto(f: Fill, spec: PriceSpec): FillDto {
  return {
    id: f.id,
    orderId: f.orderId,
    step: f.step,
    side: f.side,
    qty: f.qty,
    price: px(f.price, spec),
    liquidity: f.liquidity,
    commission: f.commission,
    exchangeFee: f.exchangeFee,
    source: f.source,
    tradeId: f.tradeId,
  };
}

export function tradeToDto(t: Trade, spec: PriceSpec): TradeDto {
  const riskTicks = t.initialStop !== null ? Math.abs(t.avgEntry - t.initialStop) : 0;
  return {
    id: t.id,
    direction: t.direction,
    openStep: t.openStep,
    closeStep: t.closeStep,
    entryQty: t.entryQty,
    exitQty: t.exitQty,
    avgEntry: avgPx(t.avgEntry, spec),
    avgExit: t.avgExit !== null ? avgPx(t.avgExit, spec) : null,
    initialStop: t.initialStop !== null ? px(t.initialStop, spec) : null,
    initialTarget: t.initialTarget !== null ? px(t.initialTarget, spec) : null,
    stopAddedLate: t.stopAddedLate,
    grossMinor: t.grossMinor,
    costsMinor: t.costsMinor,
    netAccountMinor: t.netAccountMinor,
    riskMinor: t.riskMinor,
    r: t.r,
    grossR: t.grossR,
    maePoints: pts(t.mae, spec),
    mfePoints: pts(t.mfe, spec),
    maeR: riskTicks > 0 ? t.mae / riskTicks : null,
    mfeR: riskTicks > 0 ? t.mfe / riskTicks : null,
    maxQty: t.maxQty,
    closeReason: t.closeReason,
  };
}

export function positionToDto(p: PositionView | null, sim: SimSession): PositionDto | null {
  if (!p) return null;
  const spec = sim.spec;
  const trade = sim.currentTrade();
  // stop e alvo vigentes: ordens de saída ativas mais próximas
  const exitSide = p.qty > 0 ? 'sell' : 'buy';
  const active = [...sim.orders.values()].filter(
    (o) => o.side === exitSide && (o.status === 'working' || o.status === 'held'),
  );
  const stops = active.filter((o) => o.stop !== undefined && o.type !== 'limit');
  const targets = active.filter((o) => o.type === 'limit' && o.limit !== undefined);
  const near = (xs: number[]) =>
    xs.length
      ? xs.reduce((a, b) => (Math.abs(b - sim.last) < Math.abs(a - sim.last) ? b : a))
      : null;
  const stop = near(stops.map((o) => o.stop!));
  const target = near(targets.map((o) => o.limit!));
  return {
    qty: p.qty,
    avgPrice: avgPx(p.avgPrice, spec),
    unrealizedMinor: p.unrealizedMinor,
    unrealizedAccountMinor: p.unrealizedAccountMinor,
    tradeId: p.tradeId,
    r: p.r,
    maePoints: pts(trade?.mae ?? p.mae, spec),
    mfePoints: pts(trade?.mfe ?? p.mfe, spec),
    stop: stop !== null ? px(stop, spec) : null,
    target: target !== null ? px(target, spec) : null,
  };
}

export function barToDto(b: Bar, spec: PriceSpec, openEpochMs: number): BarDto {
  return {
    time: Math.floor((openEpochMs + b.t * 1000) / 1000),
    open: px(b.o, spec),
    high: px(b.h, spec),
    low: px(b.l, spec),
    close: px(b.c, spec),
    volume: b.v,
  };
}

/** Histórico por tempo gráfico (barras com tempo em segundos UTC) para o cliente. */
export function historyToDto(h: MarketHistory, spec: PriceSpec): HistoryDto {
  const conv = (bars: readonly Bar[]): BarDto[] =>
    bars.map((b) => ({
      time: b.t,
      open: px(b.o, spec),
      high: px(b.h, spec),
      low: px(b.l, spec),
      close: px(b.c, spec),
      volume: b.v,
    }));
  return {
    source: h.source,
    bars: {
      '1D': conv(h.bars['1D']),
      '4H': conv(h.bars['4H']),
      '15m': conv(h.bars['15m']),
      '5m': conv(h.bars['5m']),
    },
  };
}

export function marketToDto(sim: SimSession, openEpochMs: number): MarketDto {
  const spec = sim.spec;
  const book = bookAt(sim.day, sim.step);
  return {
    step: sim.step,
    time: openEpochMs + sim.step * 1000,
    last: px(sim.last, spec),
    bid: px(book.bid, spec),
    ask: px(book.ask, spec),
    bids: book.bids.map((l) => ({ price: px(l.price, spec), size: l.size })),
    asks: book.asks.map((l) => ({ price: px(l.price, spec), size: l.size })),
  };
}

const SIDE_PT = { buy: 'Compra', sell: 'Venda' } as const;

function money(minor: number, currency: string): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(minor / 100);
}

/** Converte eventos do motor em mensagens curtas para o usuário. Eventos internos (ordem) não viram aviso. */
export function eventsToDto(events: readonly EngineEvent[], sim: SimSession): SessionEventDto[] {
  const spec = sim.spec;
  const cur = sim.config.accountCurrency;
  const out: SessionEventDto[] = [];
  for (const e of events) {
    switch (e.type) {
      case 'fill':
        out.push({
          kind: 'fill',
          step: e.step,
          tone: 'info',
          text: `${SIDE_PT[e.fill.side]} de ${e.fill.qty} a ${px(e.fill.price, spec)}`,
        });
        break;
      case 'reject':
        out.push({
          kind: 'reject',
          step: e.step,
          tone: 'error',
          text: e.message || REJECT_MESSAGES[e.reason],
        });
        break;
      case 'news':
        out.push({
          kind: 'news',
          step: e.step,
          tone: 'warn',
          text: `${e.event.time} ${e.event.name}: spread e volatilidade sobem`,
        });
        break;
      case 'margin_call':
        out.push({
          kind: 'margin_call',
          step: e.step,
          tone: 'warn',
          text: `Chamada de margem: nível em ${Math.floor(e.marginLevel * 100)}%`,
        });
        break;
      case 'closeout':
        out.push({
          kind: 'closeout',
          step: e.step,
          tone: 'error',
          text: 'Close-out: margem caiu a 50% e a posição foi encerrada',
        });
        break;
      case 'risk': {
        const r = e.risk;
        const text =
          r.status === 'locked'
            ? 'Limite de perda atingido: novas entradas bloqueadas até o próximo pregão'
            : r.status === 'paused'
              ? 'Pausa obrigatória após perdas seguidas'
              : 'Pausa encerrada: entradas liberadas';
        out.push({ kind: 'risk', step: e.step, tone: r.status === 'ok' ? 'info' : 'error', text });
        break;
      }
      case 'forced_flatten':
        out.push({
          kind: 'forced_flatten',
          step: e.step,
          tone: 'warn',
          text: 'Zeragem compulsória: posições encerradas antes do fechamento',
        });
        break;
      case 'trade_closed': {
        const t = e.trade;
        const r = t.r !== null ? `, ${t.r >= 0 ? '+' : ''}${t.r.toFixed(2)}R` : '';
        out.push({
          kind: 'trade_closed',
          step: e.step,
          tone: t.netAccountMinor >= 0 ? 'success' : 'warn',
          text: `${t.id} encerrado: ${money(t.netAccountMinor, cur)}${r}`,
        });
        break;
      }
      case 'negative_balance_protection':
        out.push({
          kind: 'protection',
          step: e.step,
          tone: 'warn',
          text: `Proteção de saldo negativo cobriu ${money(e.amountMinor, cur)}`,
        });
        break;
      case 'session_end':
        out.push({ kind: 'session_end', step: e.step, tone: 'info', text: 'Pregão encerrado' });
        break;
    }
  }
  return out;
}
