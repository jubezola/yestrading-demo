import { create } from 'zustand';
import {
  VENUES,
  getInstrument,
  midRate,
  priceToTicksStrict,
  tickValueMinor,
  ticksToPriceFor,
  type Currency,
  type InstrumentSpec,
  type Checklist,
  type PlaceOrderDto,
  type TradingPlan,
} from '@yestrading/shared';
import { stepToVenueTime } from '@yestrading/engine';
import { checkEntry, type EntryContext } from '@yestrading/coach';
import { askChecklist } from './checklist';
import { pushToast, request, useConnection } from './connection';
import { askConfirm } from './confirm';
import { getLocale } from './i18n';
import { sessionStack } from './timeframes';

export type EntryType = 'market' | 'limit' | 'stop';

interface TicketState {
  side: 'buy' | 'sell';
  entryType: EntryType;
  entryPrice: number | null;
  stop: number | null;
  target: number | null;
  /** Risco desta ordem (fração); null = usar o das configurações. */
  riskPct: number | null;
  /** Quantidade manual (sobrepõe o cálculo pelo risco). */
  qtyOverride: number | null;
  domQty: number;
  attachBracket: boolean;
  set(p: Partial<Omit<TicketState, 'set'>>): void;
}

export const useTicket = create<TicketState>((set) => ({
  side: 'buy',
  entryType: 'market',
  entryPrice: null,
  stop: null,
  target: null,
  riskPct: null,
  qtyOverride: null,
  domQty: 1,
  attachBracket: true,
  set: (p) => set(p),
}));

export interface TicketCalc {
  entryRef: number | null;
  qty: number;
  riskPerUnitMinor: number;
  /** Risco total na moeda da conta, para a quantidade final. */
  riskAccountMinor: number;
  /** Orçamento de risco = patrimônio × risco%. */
  budgetMinor: number;
  rr: number | null;
  marginAccountMinor: number;
  /** A quantidade pelo risco não coube na margem livre e foi reduzida. */
  limitedByMargin: boolean;
  error: string | null;
}

export function roundToTick(p: number, spec: InstrumentSpec): number {
  return ticksToPriceFor(Math.round(p / spec.tickSize), spec);
}

/** Boleta "risco primeiro": tamanho = (patrimônio × risco%) ÷ risco por unidade. */
export function calcTicket(args: {
  symbol: string;
  accountCurrency: Currency;
  equityMinor: number;
  freeMarginMinor: number;
  riskPct: number;
  side: 'buy' | 'sell';
  entryType: EntryType;
  entryPrice: number | null;
  stop: number | null;
  target: number | null;
  bid: number;
  ask: number;
  qtyOverride: number | null;
}): TicketCalc {
  const spec = getInstrument(args.symbol);
  const entryRef =
    args.entryType === 'market' ? (args.side === 'buy' ? args.ask : args.bid) : args.entryPrice;
  const empty: TicketCalc = {
    entryRef,
    qty: 0,
    riskPerUnitMinor: 0,
    riskAccountMinor: 0,
    budgetMinor: Math.round(args.equityMinor * args.riskPct),
    rr: null,
    marginAccountMinor: 0,
    limitedByMargin: false,
    error: null,
  };
  if (entryRef === null) return { ...empty, error: 'Informe o preço de entrada.' };
  if (args.stop === null) return { ...empty, error: 'Informe o stop: o tamanho sai dele.' };
  for (const p of [entryRef, args.stop, args.target]) {
    if (p !== null && priceToTicksStrict(p, spec.tickSize) === null)
      return {
        ...empty,
        error: `Preço fora do tick (${spec.tickSize.toLocaleString(getLocale(), { maximumFractionDigits: 5 })}).`,
      };
  }
  const dir = args.side === 'buy' ? 1 : -1;
  if ((args.stop - entryRef) * dir >= 0)
    return {
      ...empty,
      error:
        args.side === 'buy'
          ? 'Na compra, o stop fica abaixo da entrada.'
          : 'Na venda, o stop fica acima da entrada.',
    };
  if (args.target !== null && (args.target - entryRef) * dir <= 0)
    return { ...empty, error: 'O alvo fica do lado oposto ao stop.' };
  const fx = midRate(spec.currency, args.accountCurrency);
  const riskTicks = Math.abs(entryRef - args.stop) / spec.tickSize;
  const riskPerUnitMinor = Math.round(riskTicks * tickValueMinor(spec));
  const budgetMinor = Math.round(args.equityMinor * args.riskPct);
  const byRisk = Math.floor(budgetMinor / (riskPerUnitMinor * fx) + 1e-9);
  // margem por unidade (moeda do instrumento)
  const notionalPerUnit = (entryRef / spec.tickSize) * tickValueMinor(spec);
  const marginPerUnit =
    spec.kind === 'future'
      ? (spec.dayTradeMarginPerContract ?? 0)
      : spec.kind === 'stock'
        ? notionalPerUnit
        : notionalPerUnit / (spec.maxLeverage ?? 1);
  // a quantidade pelo risco também precisa caber na margem livre
  const byMargin =
    marginPerUnit > 0 ? Math.floor(args.freeMarginMinor / (marginPerUnit * fx) + 1e-9) : Infinity;
  const auto = Math.max(0, Math.min(byRisk, byMargin));
  const qty = args.qtyOverride ?? auto;
  const rr =
    args.target !== null ? Math.abs(args.target - entryRef) / Math.abs(entryRef - args.stop) : null;
  const marginAccountMinor = Math.round(qty * marginPerUnit * fx);
  let error: string | null = null;
  if (qty < 1)
    error =
      byRisk < 1
        ? 'Risco por unidade maior que o orçamento: aproxime o stop ou aumente o risco%.'
        : 'Sem margem livre para essa entrada.';
  else if (marginAccountMinor > args.freeMarginMinor)
    error = 'Quantidade acima da margem livre da conta.';
  return {
    entryRef,
    qty,
    riskPerUnitMinor,
    riskAccountMinor: Math.round(qty * riskPerUnitMinor * fx),
    budgetMinor,
    rr,
    marginAccountMinor,
    limitedByMargin: args.qtyOverride === null && byMargin < byRisk,
    error,
  };
}

const SIDE = { buy: 'compra', sell: 'venda' } as const;

/** A ordem abre ou aumenta posição? (mesma regra do servidor) */
function opensPosition(order: PlaceOrderDto, posQty: number): boolean {
  const opens = (side: 'buy' | 'sell', qty: number) => {
    const dir = side === 'buy' ? 1 : -1;
    return posQty === 0 || Math.sign(posQty) === dir || qty > Math.abs(posQty);
  };
  if (order.kind === 'oco') return order.legs.some((l) => opens(l.side, l.qty));
  return opens(order.side, order.qty);
}

/** Contexto da entrada para a revisão pré-trade, a partir do estado da sessão. */
function entryContext(
  order: PlaceOrderDto,
  plan: TradingPlan,
): Omit<EntryContext, 'checklist'> | null {
  const s = useConnection.getState().session;
  if (!s || order.kind === 'oco') return null;
  const spec = getInstrument(s.meta.symbol);
  const m = s.market;
  let entry: number;
  let stop: number | null;
  let target: number | null;
  if (order.kind === 'bracket') {
    entry =
      order.entryType === 'market'
        ? order.side === 'buy'
          ? m.ask
          : m.bid
        : (order.entryPrice ?? m.last);
    stop = order.stop;
    target = order.target;
  } else {
    entry = order.limit ?? order.stop ?? (order.side === 'buy' ? m.ask : m.bid);
    stop = null;
    target = null;
  }
  const fx = midRate(spec.currency, s.account.currency);
  const riskAccountMinor =
    stop !== null
      ? Math.round((Math.abs(entry - stop) / spec.tickSize) * tickValueMinor(spec) * order.qty * fx)
      : null;
  const venue = VENUES[spec.venue];
  return {
    plan,
    symbol: spec.symbol,
    entry,
    stop,
    target,
    riskAccountMinor,
    equityMinor: s.account.equityMinor,
    step: m.step,
    flattenStep: s.meta.flattenStep,
    exchangeTime: stepToVenueTime(venue, m.step).slice(0, 5),
    calendarSteps: s.meta.calendar.map((e) => e.step),
    tradeNumber: s.risk.tradesToday + (s.position ? 0 : 1),
    // o stack de tempos gráficos no momento da entrada (1D/4H decidem o lado)
    side: order.side === 'buy' ? 'long' : 'short',
    stack: sessionStack(s),
  };
}

/** Regras que estavam ✓ na revisão e falham com o estado atual do mercado. */
export function newlyFailing(before: EntryContext, now: EntryContext): string[] {
  const was = new Set(
    checkEntry(before)
      .filter((i) => !i.ok)
      .map((i) => i.id),
  );
  return checkEntry(now)
    .filter((i) => !i.ok && !was.has(i.id))
    .map((i) => i.label);
}

/**
 * Envia uma ordem. No modo disciplina, ordens que abrem posição passam pelo checklist
 * pré-trade (que já serve de confirmação); senão, confirmação opcional.
 * Devolve true se o servidor aceitou.
 */
export async function placeOrder(
  order: PlaceOrderDto,
  summary: string,
  opts: { confirm: boolean; plan: TradingPlan },
): Promise<boolean> {
  const s = useConnection.getState().session;
  const opening = opensPosition(order, s ? (s.position?.qty ?? 0) : 0);
  let checklist: Checklist | null = null;
  if (opts.plan.disciplineMode && opening) {
    const ctx = entryContext(order, opts.plan);
    if (ctx) {
      checklist = await askChecklist(ctx, summary);
      if (!checklist) return false;
      // o checklist avaliou o preço de quando abriu; se o mercado andou e alguma regra
      // passou a falhar (risco, R:R…), a ordem não sai com os números antigos
      const now = entryContext(order, opts.plan);
      const broken = now ? newlyFailing({ ...ctx, checklist }, { ...now, checklist }) : [];
      if (broken.length) {
        pushToast({
          kind: 'reject',
          tone: 'warn',
          text: `O preço andou enquanto você preenchia o checklist e a ordem deixou de cumprir o plano (${broken.join('; ')}). Revise a boleta e envie de novo.`,
        });
        return false;
      }
    }
  } else if (opts.confirm && !(await askConfirm(summary))) return false;
  const res = await request({ type: 'order.place', order, ...(checklist ? { checklist } : {}) });
  return res.ok;
}

export function describeOrder(o: PlaceOrderDto, decimals: number): string {
  const f = (p: number) =>
    p.toLocaleString(getLocale(), {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  if (o.kind === 'bracket') {
    const entry =
      o.entryType === 'market'
        ? 'a mercado'
        : `${o.entryType === 'limit' ? 'limite' : 'stop'} ${f(o.entryPrice!)}`;
    return `Bracket de ${SIDE[o.side]}: ${o.qty} ${entry}, stop ${f(o.stop)}, alvo ${f(o.target)}`;
  }
  if (o.kind === 'single') {
    const at =
      o.limit !== undefined
        ? ` a ${f(o.limit)}`
        : o.stop !== undefined
          ? ` com stop ${f(o.stop)}`
          : ' a mercado';
    return `${SIDE[o.side][0]!.toUpperCase()}${SIDE[o.side].slice(1)} de ${o.qty}${at}`;
  }
  return 'Ordem OCO';
}

export function warnNoStop() {
  pushToast({
    kind: 'reject',
    tone: 'warn',
    text: 'Defina o stop na boleta: o DOM e os atalhos usam a mesma distância de stop e alvo.',
  });
}
