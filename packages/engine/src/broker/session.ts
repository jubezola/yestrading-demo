import {
  DEFAULT_FX,
  VENUES,
  getInstrument,
  midRate,
  tickValueMinor,
  type CostSpec,
  type Currency,
  type FxConfig,
  type InstrumentSpec,
  type VenueSpec,
} from '@yestrading/shared';
import { barAt } from '../market/bars';
import { bookAt, quoteAt, type BookLevel } from '../market/book';
import { generateDay, type MarketDay } from '../market/generator';
import { flattenStep } from '../market/session-time';
import { Ledger, type LedgerKind } from './ledger';
import {
  DEFAULT_RISK_LIMITS,
  REJECT_MESSAGES,
  type BracketInput,
  type CloseReason,
  type Command,
  type CommandResult,
  type EngineEvent,
  type Fill,
  type FillSource,
  type LoggedCommand,
  type Order,
  type RejectReason,
  type RiskLimits,
  type RiskState,
  type SessionConfig,
  type SessionStatus,
  type Side,
  type SingleOrderInput,
  type Trade,
} from './types';

interface Lot {
  price: number;
  qty: number;
}

const ACTIVE = new Set(['held', 'working', 'triggered']);
const LIMIT_PARTICIPATION = 0.5;
const LATE_STOP_SECONDS = 10;

export interface PositionView {
  qty: number;
  avgPrice: number;
  unrealizedMinor: number;
  unrealizedAccountMinor: number;
  tradeId: string;
  r: number | null;
  mae: number;
  mfe: number;
}

export interface AccountView {
  currency: Currency;
  openingMinor: number;
  cashMinor: number;
  equityMinor: number;
  dailyPnlMinor: number;
  marginUsedMinor: number;
  freeMarginMinor: number;
  /** Patrimônio ÷ margem usada (null sem posição). */
  marginLevel: number | null;
}

export interface SessionSnapshot {
  step: number;
  totalSteps: number;
  flattenStep: number;
  status: SessionStatus;
  last: number;
  bid: number;
  ask: number;
  position: PositionView | null;
  orders: Order[];
  account: AccountView;
  risk: RiskState;
  trades: Trade[];
}

/**
 * Pregão simulado + corretora. Puro e determinístico: mesma config + mesmos comandos nos mesmos
 * passos ⇒ mesmo resultado. O tempo avança só por `advance()`; comandos valem no passo atual.
 */
export class SimSession {
  readonly config: SessionConfig;
  readonly spec: InstrumentSpec;
  readonly venue: VenueSpec;
  readonly day: MarketDay;
  readonly ledger = new Ledger();
  readonly fills: Fill[] = [];
  readonly trades: Trade[] = [];
  readonly orders = new Map<string, Order>();
  readonly commandLog: LoggedCommand[] = [];

  private readonly costs: CostSpec;
  private readonly fx: FxConfig;
  private readonly risk: RiskLimits;
  private readonly tickMinor: number;
  private readonly flattenAt: number;
  private readonly protection: boolean;

  private stepIdx = 0;
  private sessionStatus: SessionStatus = 'open';
  private lots: Lot[] = [];
  private posQty = 0;
  private openTrade: Trade | null = null;
  private events: EngineEvent[] = [];
  private seq = { order: 0, fill: 0, trade: 0, bracket: 0, oco: 0 };
  private riskState: RiskState = {
    status: 'ok',
    reason: null,
    pausedUntil: null,
    tradesToday: 0,
    consecutiveLosses: 0,
    dailyR: 0,
  };
  private marginCallActive = false;

  constructor(config: SessionConfig, opts: { day?: MarketDay } = {}) {
    this.config = config;
    this.spec = getInstrument(config.symbol);
    this.venue = VENUES[this.spec.venue];
    if (config.replay && !opts.day)
      throw new Error('Sessão de replay precisa do dia montado a partir do dataset.');
    this.day =
      opts.day ?? generateDay(config.seed, this.spec, this.venue, config.scenario ?? 'auto');
    this.costs = { ...this.spec.costs, ...config.costs };
    this.fx = config.fx ?? DEFAULT_FX;
    this.risk = { ...DEFAULT_RISK_LIMITS, maxQty: this.spec.defaultMaxQty, ...config.risk };
    this.tickMinor = tickValueMinor(this.spec);
    this.flattenAt = flattenStep(this.venue);
    this.protection = config.negativeBalanceProtection ?? this.spec.kind === 'cfd';
    this.ledger.post(0, 'opening', 'Saldo de abertura', [
      { account: 'capital', currency: config.accountCurrency, amount: -config.openingBalanceMinor },
      { account: 'cash', currency: config.accountCurrency, amount: config.openingBalanceMinor },
    ]);
    this.emitNews(0);
  }

  /** Reconstrói uma sessão aplicando o log de comandos até `toStep`. */
  static replay(
    config: SessionConfig,
    log: readonly LoggedCommand[],
    toStep: number,
    opts: { day?: MarketDay } = {},
  ): SimSession {
    const s = new SimSession(config, opts);
    let i = 0;
    while (true) {
      while (i < log.length && log[i]!.step === s.step) s.apply(log[i++]!.cmd);
      if (s.step >= toStep || s.status === 'ended') break;
      s.advance(1);
    }
    s.drainEvents();
    return s;
  }

  get step(): number {
    return this.stepIdx;
  }

  get status(): SessionStatus {
    return this.sessionStatus;
  }

  get last(): number {
    return this.day.last[this.stepIdx] ?? 0;
  }

  drainEvents(): EngineEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ───────────────────────────── tempo ─────────────────────────────

  /** Avança `n` segundos de pregão. Devolve quantos passos avançou. */
  advance(n = 1): number {
    let done = 0;
    while (done < n && this.sessionStatus !== 'ended') {
      if (this.stepIdx >= this.day.totalSteps - 1) {
        this.endSession();
        break;
      }
      this.stepIdx++;
      done++;
      this.onStep();
    }
    return done;
  }

  private onStep() {
    const s = this.stepIdx;
    this.emitNews(s);
    if (s % 60 === 0) this.onMinuteClosed();
    if (
      this.riskState.status === 'paused' &&
      this.riskState.pausedUntil !== null &&
      s >= this.riskState.pausedUntil
    ) {
      this.riskState = { ...this.riskState, status: 'ok', reason: null, pausedUntil: null };
      this.emit({ type: 'risk', step: s, risk: { ...this.riskState } });
    }
    this.updateTrailing();
    this.processTriggers();
    this.processRestingLimits();
    this.updateExcursions();
    this.refreshInitialStop();
    this.checkMargin();
    if (
      s === this.flattenAt &&
      this.venue.forcedFlattenMinutesBeforeClose > 0 &&
      this.sessionStatus === 'open'
    ) {
      this.sessionStatus = 'closing';
      const hadPosition = this.posQty !== 0;
      this.cancelAll('forced_flatten');
      if (hadPosition) {
        this.closePosition('flatten_eod');
        this.chargeFlattenFee();
      }
      this.emit({ type: 'forced_flatten', step: s });
    }
    if (s >= this.day.totalSteps - 1) this.endSession();
  }

  /** Encerra o pregão agora (usuário encerrou a sessão): cancela ordens e zera a posição. */
  finish(): void {
    this.endSession();
  }

  private endSession() {
    if (this.sessionStatus === 'ended') return;
    this.cancelAll('session_end');
    if (this.posQty !== 0) this.closePosition('session_end');
    this.sessionStatus = 'ended';
    this.emit({ type: 'session_end', step: this.stepIdx });
  }

  private emitNews(step: number) {
    for (const ev of this.day.calendar)
      if (ev.step === step) this.emit({ type: 'news', step, event: ev });
  }

  // ─────────────────────────── comandos ────────────────────────────

  apply(cmd: Command): CommandResult {
    this.commandLog.push({ step: this.stepIdx, cmd });
    if (this.sessionStatus === 'ended') return this.reject('market_closed');
    switch (cmd.type) {
      case 'place':
        return this.placeSingle(cmd.order, 'single');
      case 'bracket':
        return this.placeBracket(cmd.bracket);
      case 'oco':
        return this.placeOco(cmd.legs);
      case 'modify':
        return this.modify(cmd.id, cmd);
      case 'cancel': {
        const o = this.orders.get(cmd.id);
        if (!o || !ACTIVE.has(o.status)) return this.reject('unknown_order', cmd.id);
        this.cancel(o, 'user');
        if (o.bracketId) this.syncBracket(o.bracketId);
        return { ok: true, orderIds: [o.id] };
      }
      case 'cancel_all':
        this.cancelAll('user');
        return { ok: true, orderIds: [] };
      case 'flatten':
        this.cancelAll('flatten');
        if (this.posQty !== 0) this.closePosition('flatten');
        return { ok: true, orderIds: [] };
    }
  }

  private reject(reason: RejectReason, orderId?: string): CommandResult {
    this.emit({
      type: 'reject',
      step: this.stepIdx,
      reason,
      message: REJECT_MESSAGES[reason],
      ...(orderId ? { orderId } : {}),
    });
    return { ok: false, orderIds: [], reason };
  }

  /** Valida uma ordem simples; devolve o motivo de rejeição ou null. */
  private validate(o: SingleOrderInput, reduceOnly: boolean): RejectReason | null {
    if (!Number.isInteger(o.qty) || o.qty < 1) return 'invalid_qty';
    const needLimit = o.type === 'limit' || o.type === 'stop_limit';
    const needStop = o.type === 'stop' || o.type === 'stop_limit';
    for (const p of [needLimit ? o.limit : 0, needStop ? o.stop : 0]) {
      if (p === undefined || !Number.isInteger(p) || p < 0) return 'invalid_price';
    }
    if (needLimit && o.limit! < 1) return 'invalid_price';
    if (needStop && o.stop! < 1) return 'invalid_price';
    if (needStop) {
      if (o.side === 'buy' && o.stop! <= this.last) return 'stop_wrong_side';
      if (o.side === 'sell' && o.stop! >= this.last) return 'stop_wrong_side';
    }
    if (o.type === 'trailing_stop') {
      if (!o.trail) return 'invalid_price';
      if (o.trail.mode === 'ticks' && (!Number.isInteger(o.trail.distance) || o.trail.distance < 1))
        return 'invalid_price';
      if (o.trail.mode === 'atr' && !(o.trail.mult > 0)) return 'invalid_price';
    }
    if (!reduceOnly && this.isOpening(o.side, o.qty))
      return this.validateOpening(o.side, o.qty, o.limit ?? o.stop ?? this.last);
    return null;
  }

  private validateOpening(side: Side, qty: number, refPrice: number): RejectReason | null {
    if (this.sessionStatus !== 'open') return 'market_closed';
    if (this.riskState.status === 'locked') return 'risk_locked';
    if (this.riskState.status === 'paused') return 'risk_paused';
    const projected = this.projectedAbsQty(side, qty);
    if (this.risk.maxQty !== null && (qty > this.risk.maxQty || projected > this.risk.maxQty))
      return 'max_qty';
    if (
      this.posQty === 0 &&
      this.risk.maxTradesPerDay !== null &&
      this.riskState.tradesToday >= this.risk.maxTradesPerDay
    )
      return 'max_trades';
    const required = this.marginRequirementAccount(projected, refPrice);
    if (required > this.equityAccount()) return 'insufficient_margin';
    return null;
  }

  private isOpening(side: Side, qty: number): boolean {
    const dir = side === 'buy' ? 1 : -1;
    if (this.posQty === 0 || Math.sign(this.posQty) === dir) return true;
    return qty > Math.abs(this.posQty);
  }

  private projectedAbsQty(side: Side, qty: number): number {
    const dir = side === 'buy' ? 1 : -1;
    return Math.abs(this.posQty + dir * qty);
  }

  private newOrder(
    input: SingleOrderInput,
    role: Order['role'],
    extra: Partial<Order> = {},
  ): Order {
    const o: Order = {
      id: `O${++this.seq.order}`,
      side: input.side,
      type: input.type,
      qty: input.qty,
      filled: 0,
      tif: input.tif ?? 'day',
      status: 'working',
      role,
      reduceOnly: false,
      createdStep: this.stepIdx,
      updatedStep: this.stepIdx,
      avgFill: null,
      commissionPaid: 0,
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      ...(input.stop !== undefined ? { stop: input.stop } : {}),
      ...(input.trail ? { trail: input.trail } : {}),
      ...extra,
    };
    this.orders.set(o.id, o);
    return o;
  }

  private placeSingle(
    input: SingleOrderInput,
    role: Order['role'],
    extra: Partial<Order> = {},
  ): CommandResult {
    const reason = this.validate(input, extra.reduceOnly ?? false);
    if (reason) return this.reject(reason);
    let trailInit: { stop: number; anchor: number } | null = null;
    if (input.type === 'trailing_stop') {
      const dist = this.trailDistance(input.trail!);
      if (dist === null) return this.reject('atr_unavailable');
      const anchor = this.last;
      trailInit = { anchor, stop: input.side === 'sell' ? anchor - dist : anchor + dist };
    }
    const o = this.newOrder(input, role, extra);
    if (trailInit) {
      o.stop = trailInit.stop;
      o.trailAnchor = trailInit.anchor;
    }
    this.emitOrder(o);
    this.tryImmediate(o);
    return { ok: true, orderIds: [o.id] };
  }

  private placeBracket(b: BracketInput): CommandResult {
    const ref =
      b.entry.type === 'market'
        ? b.side === 'buy'
          ? quoteAt(this.day, this.stepIdx).ask
          : quoteAt(this.day, this.stepIdx).bid
        : b.entry.price;
    if (ref === undefined || !Number.isInteger(ref)) return this.reject('invalid_price');
    if (!Number.isInteger(b.stop) || !Number.isInteger(b.target) || b.stop < 1 || b.target < 1)
      return this.reject('invalid_price');
    const geometryOk =
      b.side === 'buy' ? b.stop < ref && ref < b.target : b.target < ref && ref < b.stop;
    if (!geometryOk) return this.reject('bracket_geometry');
    const entryInput: SingleOrderInput = {
      side: b.side,
      type: b.entry.type,
      qty: b.qty,
      ...(b.entry.type === 'limit' ? { limit: ref } : {}),
      ...(b.entry.type === 'stop' ? { stop: ref } : {}),
      tif: b.tif ?? 'day',
    };
    const reason = this.validate(entryInput, false);
    if (reason) return this.reject(reason);
    const bracketId = `B${++this.seq.bracket}`;
    const exitSide: Side = b.side === 'buy' ? 'sell' : 'buy';
    const entry = this.newOrder(entryInput, 'entry', { bracketId });
    const stop = this.newOrder({ side: exitSide, type: 'stop', qty: b.qty, stop: b.stop }, 'stop', {
      bracketId,
      reduceOnly: true,
      status: 'held',
      qty: 0,
    });
    const target = this.newOrder(
      { side: exitSide, type: 'limit', qty: b.qty, limit: b.target },
      'target',
      {
        bracketId,
        reduceOnly: true,
        status: 'held',
        qty: 0,
      },
    );
    for (const o of [entry, stop, target]) this.emitOrder(o);
    this.tryImmediate(entry);
    return { ok: true, orderIds: [entry.id, stop.id, target.id] };
  }

  private placeOco(legs: [SingleOrderInput, SingleOrderInput]): CommandResult {
    for (const l of legs) {
      const r = this.validate(l, false);
      if (r) return this.reject(r);
    }
    const ocoGroup = `C${++this.seq.oco}`;
    const ids: string[] = [];
    for (const l of legs) {
      const o = this.newOrder(l, 'oco', { ocoGroup });
      this.emitOrder(o);
      ids.push(o.id);
    }
    for (const id of ids) {
      const o = this.orders.get(id)!;
      if (ACTIVE.has(o.status)) this.tryImmediate(o);
    }
    return { ok: true, orderIds: ids };
  }

  private modify(id: string, ch: { qty?: number; limit?: number; stop?: number }): CommandResult {
    const o = this.orders.get(id);
    if (!o || !ACTIVE.has(o.status)) return this.reject('unknown_order', id);
    if (o.type === 'market') return this.reject('not_modifiable', id);
    if (ch.qty !== undefined) {
      if (o.reduceOnly) return this.reject('not_modifiable', id);
      if (!Number.isInteger(ch.qty) || ch.qty <= o.filled) return this.reject('invalid_qty', id);
      const extra = ch.qty - o.qty;
      if (extra > 0 && this.isOpening(o.side, extra)) {
        const r = this.validateOpening(o.side, extra, o.limit ?? o.stop ?? this.last);
        if (r) return this.reject(r, id);
      }
    }
    if (ch.limit !== undefined) {
      if (o.limit === undefined || !Number.isInteger(ch.limit) || ch.limit < 1)
        return this.reject('invalid_price', id);
    }
    if (ch.stop !== undefined) {
      if (o.stop === undefined || !Number.isInteger(ch.stop) || ch.stop < 1)
        return this.reject('invalid_price', id);
      if (o.status !== 'held' && o.status !== 'triggered') {
        if (o.side === 'buy' && ch.stop <= this.last) return this.reject('stop_wrong_side', id);
        if (o.side === 'sell' && ch.stop >= this.last) return this.reject('stop_wrong_side', id);
      }
    }
    if (ch.qty !== undefined) o.qty = ch.qty;
    if (ch.limit !== undefined) o.limit = ch.limit;
    if (ch.stop !== undefined) {
      o.stop = ch.stop;
      if (o.type === 'trailing_stop') o.trailAnchor = this.last;
    }
    o.updatedStep = this.stepIdx;
    this.emitOrder(o);
    if (o.status === 'working' && (o.type === 'limit' || o.type === 'stop_limit'))
      this.tryImmediate(o);
    return { ok: true, orderIds: [o.id] };
  }

  private cancel(o: Order, reason: string) {
    if (!ACTIVE.has(o.status)) return;
    o.status = 'cancelled';
    o.cancelReason = reason;
    o.updatedStep = this.stepIdx;
    this.emitOrder(o);
  }

  private cancelAll(reason: string) {
    for (const o of this.orders.values()) this.cancel(o, reason);
  }

  // ─────────────────────────── execução ────────────────────────────

  /** Execução imediata na colocação: mercado, limite executável. */
  private tryImmediate(o: Order) {
    if (o.status !== 'working') return;
    if (o.type === 'market') {
      this.executeAgainstBook(o, o.qty - o.filled, null, 'order');
      if (ACTIVE.has(o.status)) this.cancel(o, 'no_liquidity');
    } else if (o.type === 'limit') {
      this.executeMarketableLimit(o);
    }
    if (o.tif === 'ioc' && ACTIVE.has(o.status) && (o.type === 'market' || o.type === 'limit'))
      this.cancel(o, 'ioc');
  }

  private executeMarketableLimit(o: Order) {
    const q = quoteAt(this.day, this.stepIdx);
    const lim = o.limit!;
    const marketable = o.side === 'buy' ? lim >= q.ask : lim <= q.bid;
    if (marketable) this.executeAgainstBook(o, o.qty - o.filled, lim, 'order');
  }

  /** Consome o livro nível a nível (slippage), respeitando um preço limite opcional. */
  private executeAgainstBook(
    o: Order | null,
    qty: number,
    limit: number | null,
    source: FillSource,
    side?: Side,
  ) {
    const s = side ?? o!.side;
    const ladderOf = (levels: number): BookLevel[] => {
      const book = bookAt(this.day, this.stepIdx, levels);
      return s === 'buy' ? book.asks : book.bids;
    };
    let ladder = ladderOf(10);
    let i = 0;
    let remaining = qty;
    while (remaining > 0) {
      if (i >= ladder.length) {
        // ordem grande a mercado: aprofunda o livro e continua do nível onde parou
        if (limit !== null || ladder.length >= 200) break;
        ladder = ladderOf(200);
        if (i >= ladder.length) break;
      }
      const lvl = ladder[i++]!;
      if (limit !== null && (s === 'buy' ? lvl.price > limit : lvl.price < limit)) break;
      const done = this.fill(o, s, Math.min(remaining, lvl.size), lvl.price, 'taker', source);
      if (done <= 0) return;
      remaining -= done;
    }
  }

  /** Limites ativados neste passo (stop-limite): valem só contra o preço atual, não o caminho (gap). */
  private readonly triggeredNow = new Set<string>();

  private processTriggers() {
    this.triggeredNow.clear();
    const prev = this.day.last[this.stepIdx - 1] ?? this.last;
    const hi = Math.max(prev, this.last);
    const lo = Math.min(prev, this.last);
    for (const o of [...this.orders.values()]) {
      if (o.status !== 'working') continue;
      if (o.type !== 'stop' && o.type !== 'stop_limit' && o.type !== 'trailing_stop') continue;
      const hit = o.side === 'buy' ? hi >= o.stop! : lo <= o.stop!;
      if (!hit) continue;
      if (o.type === 'stop_limit') {
        // vira limite; só executa se o preço permitir
        o.status = 'working';
        o.type = 'limit';
        o.updatedStep = this.stepIdx;
        this.triggeredNow.add(o.id);
        this.emitOrder(o);
        this.executeMarketableLimit(o);
        continue;
      }
      o.status = 'triggered';
      o.updatedStep = this.stepIdx;
      this.emitOrder(o);
      const source: FillSource =
        o.role === 'stop' || o.reduceOnly || o.type === 'trailing_stop' ? 'stop' : 'order';
      this.executeAgainstBook(o, o.qty - o.filled, null, source);
      if (ACTIVE.has(o.status)) this.cancel(o, 'no_liquidity');
    }
  }

  /** Limite em repouso só executa quando o preço negocia através dele (fila conservadora). */
  private processRestingLimits() {
    const prev = this.day.last[this.stepIdx - 1] ?? this.last;
    const lo = Math.min(prev, this.last);
    const hi = Math.max(prev, this.last);
    const volume = this.day.volume[this.stepIdx] ?? 0;
    let available = Math.max(1, Math.floor(volume * LIMIT_PARTICIPATION));
    for (const o of [...this.orders.values()]) {
      if (o.status !== 'working' || o.type !== 'limit' || available <= 0) continue;
      const fresh = this.triggeredNow.has(o.id);
      const through =
        o.side === 'buy'
          ? (fresh ? this.last : lo) < o.limit!
          : (fresh ? this.last : hi) > o.limit!;
      if (!through) continue;
      const q = Math.min(o.qty - o.filled, available);
      const source: FillSource = o.role === 'target' ? 'target' : 'order';
      const done = this.fill(o, o.side, q, o.limit!, 'maker', source);
      available -= done;
    }
  }

  private updateTrailing() {
    for (const o of this.orders.values()) {
      if (o.type !== 'trailing_stop' || o.status !== 'working' || !o.trail) continue;
      const dist = this.trailDistance(o.trail);
      if (dist === null) continue;
      if (o.side === 'sell') {
        o.trailAnchor = Math.max(o.trailAnchor ?? this.last, this.last);
        const ns = o.trailAnchor - dist;
        if (ns > (o.stop ?? -Infinity)) {
          o.stop = ns;
          this.emitOrder(o);
        }
      } else {
        o.trailAnchor = Math.min(o.trailAnchor ?? this.last, this.last);
        const ns = o.trailAnchor + dist;
        if (ns < (o.stop ?? Infinity)) {
          o.stop = ns;
          this.emitOrder(o);
        }
      }
    }
  }

  /** Distância do trailing em ticks; ATR de Wilder (14) em barras de 1 min fechadas. */
  private trailDistance(trail: NonNullable<Order['trail']>): number | null {
    if (trail.mode === 'ticks') return trail.distance;
    if (this.atrState.count < 3) return null;
    return Math.max(1, Math.ceil(this.atrState.value * trail.mult));
  }

  /** ATR incremental: média simples até 14 barras, depois suavização de Wilder. */
  private readonly atrState = { count: 0, value: 0, prevClose: NaN };

  private onMinuteClosed() {
    const start = this.stepIdx - 60;
    if (start < 0) return;
    const b = barAt(this.day, 60, start, this.stepIdx - 1);
    const st = this.atrState;
    const tr = Number.isNaN(st.prevClose)
      ? b.h - b.l
      : Math.max(b.h - b.l, Math.abs(b.h - st.prevClose), Math.abs(b.l - st.prevClose));
    st.count++;
    st.value = st.count <= 14 ? st.value + (tr - st.value) / st.count : (st.value * 13 + tr) / 14;
    st.prevClose = b.c;
  }

  /**
   * Registra uma execução. Respeita reduceOnly (nunca inverte a posição).
   * Devolve a quantidade executada.
   */
  private fill(
    o: Order | null,
    side: Side,
    want: number,
    price: number,
    liquidity: Fill['liquidity'],
    source: FillSource,
  ): number {
    let qty = want;
    if (o?.reduceOnly) {
      const dir = side === 'buy' ? 1 : -1;
      const allowed =
        this.posQty !== 0 && Math.sign(this.posQty) !== dir ? Math.abs(this.posQty) : 0;
      qty = Math.min(qty, allowed);
      if (qty <= 0) {
        this.cancel(o, 'reduce_only');
        if (o.bracketId) this.syncBracket(o.bracketId);
        return 0;
      }
    }
    if (qty <= 0) return 0;

    // custos
    const notional = price * qty * this.tickMinor; // em unidades mínimas
    let commission = this.costs.commissionPerUnit * qty + this.costs.commissionPct * notional;
    // corretagem fixa e mínimo por ordem: cobrados no primeiro fill (zeragens contam como uma ordem)
    const firstFillOfOrder = !o || o.filled === 0;
    if (firstFillOfOrder)
      commission = Math.max(
        commission + this.costs.commissionPerOrder,
        this.costs.commissionMinPerOrder,
      );
    commission = Math.round(commission);
    const exchangeFee = Math.round(
      this.costs.exchangeFeePerUnit * qty + this.costs.exchangeFeePct * notional,
    );

    const fillId = `F${++this.seq.fill}`;
    const { tradeId, closedTrade, closingQty } = this.applyToPosition(
      side,
      qty,
      price,
      fillId,
      source,
    );

    const f: Fill = {
      id: fillId,
      orderId: o?.id ?? null,
      step: this.stepIdx,
      side,
      qty,
      price,
      liquidity,
      commission,
      exchangeFee,
      source,
      tradeId,
    };
    this.fills.push(f);
    // custos: proporcionais entre o trade que fechou e o que abriu (quando a execução inverte a posição)
    const opened = closingQty < qty ? this.openTrade : null;
    const split = (amount: number): Array<[Trade | null, number]> => {
      if (closedTrade && opened) {
        const a = Math.round((amount * closingQty) / qty);
        return [
          [closedTrade, a],
          [opened, amount - a],
        ];
      }
      return [[closedTrade ?? this.openTrade, amount]];
    };
    for (const [t, amt] of split(commission))
      this.postCost('commission', 'fees:commission', amt, `Corretagem ${fillId}`, t);
    for (const [t, amt] of split(exchangeFee))
      this.postCost('exchange_fee', 'fees:exchange', amt, `Emolumentos ${fillId}`, t);
    this.emit({ type: 'fill', step: this.stepIdx, fill: f });

    if (o) {
      const prevFilled = o.filled;
      o.avgFill = ((o.avgFill ?? 0) * prevFilled + price * qty) / (prevFilled + qty);
      o.filled += qty;
      o.commissionPaid += commission;
      if (o.filled >= o.qty) o.status = 'filled';
      o.updatedStep = this.stepIdx;
      this.emitOrder(o);
      if (o.ocoGroup)
        for (const sib of this.orders.values())
          if (sib.ocoGroup === o.ocoGroup && sib.id !== o.id) this.cancel(sib, 'oco');
      if (o.bracketId) this.syncBracket(o.bracketId);
    }
    if (closedTrade) this.finalizeTrade(closedTrade);
    this.refreshInitialStop();
    return qty;
  }

  /** Lança um custo (moeda do instrumento) no caixa e o atribui ao trade (custo e líquido na moeda da conta). */
  private postCost(
    kind: LedgerKind,
    counter: 'fees:commission' | 'fees:exchange' | 'fees:flatten',
    amount: number,
    memo: string,
    trade: Trade | null,
  ) {
    if (amount === 0) return;
    const tradeId = trade?.id;
    const { cashDelta } = this.ledger.transferToCash({
      step: this.stepIdx,
      kind,
      memo,
      counter,
      amount: -amount,
      from: this.spec.currency,
      to: this.config.accountCurrency,
      fx: this.fx,
      ...(tradeId ? { tradeId } : {}),
    });
    if (trade) {
      trade.netAccountMinor += cashDelta;
      trade.costsMinor += amount;
    }
    this.applyProtection();
  }

  /** Aplica a execução à posição (FIFO). Lança P&L realizado no ledger. */
  private applyToPosition(
    side: Side,
    qty: number,
    price: number,
    fillId: string,
    source: FillSource,
  ): { tradeId: string; closedTrade: Trade | null; closingQty: number } {
    const dir = side === 'buy' ? 1 : -1;
    let remaining = qty;
    let realizedTicks = 0;
    let closingQty = 0;
    let closedTrade: Trade | null = null;
    let tradeId = this.openTrade?.id ?? '';

    while (remaining > 0 && this.posQty !== 0 && Math.sign(this.posQty) !== dir) {
      const lot = this.lots[0]!;
      const take = Math.min(remaining, lot.qty);
      realizedTicks += (price - lot.price) * take * Math.sign(this.posQty);
      lot.qty -= take;
      this.posQty += dir * take;
      remaining -= take;
      closingQty += take;
      if (lot.qty === 0) this.lots.shift();
    }

    if (closingQty > 0 && this.openTrade) {
      const t = this.openTrade;
      tradeId = t.id;
      t.avgExit = ((t.avgExit ?? 0) * t.exitQty + price * closingQty) / (t.exitQty + closingQty);
      t.exitQty += closingQty;
      t.fillIds.push(fillId);
      const gross = realizedTicks * this.tickMinor;
      t.grossMinor += gross;
      if (gross !== 0) {
        const { cashDelta } = this.ledger.transferToCash({
          step: this.stepIdx,
          kind: 'realized_pnl',
          memo: `Resultado ${t.id} (${fillId})`,
          counter: 'pnl',
          amount: gross,
          from: this.spec.currency,
          to: this.config.accountCurrency,
          fx: this.fx,
          tradeId: t.id,
        });
        t.netAccountMinor += cashDelta;
      }
      if (this.posQty === 0) {
        t.closeStep = this.stepIdx;
        t.closeReason = closeReasonFor(source);
        closedTrade = t;
        this.openTrade = null;
      }
    }

    if (remaining > 0) {
      if (this.posQty === 0) {
        this.openTrade = {
          id: `T${++this.seq.trade}`,
          direction: dir > 0 ? 'long' : 'short',
          openStep: this.stepIdx,
          closeStep: null,
          entryQty: 0,
          exitQty: 0,
          avgEntry: 0,
          avgExit: null,
          initialStop: null,
          initialTarget: null,
          stopAddedLate: false,
          grossMinor: 0,
          costsMinor: 0,
          netAccountMinor: 0,
          riskMinor: null,
          r: null,
          grossR: null,
          mae: 0,
          mfe: 0,
          maxQty: 0,
          closeReason: null,
          fillIds: [],
        };
        this.riskState = { ...this.riskState, tradesToday: this.riskState.tradesToday + 1 };
      }
      const t = this.openTrade!;
      tradeId = t.id;
      t.avgEntry = (t.avgEntry * t.entryQty + price * remaining) / (t.entryQty + remaining);
      t.entryQty += remaining;
      if (!t.fillIds.includes(fillId)) t.fillIds.push(fillId);
      this.lots.push({ price, qty: remaining });
      this.posQty += dir * remaining;
      t.maxQty = Math.max(t.maxQty, Math.abs(this.posQty));
    }
    return { tradeId, closedTrade, closingQty };
  }

  private finalizeTrade(t: Trade) {
    if (t.initialStop !== null) {
      const riskTicks = Math.abs(t.avgEntry - t.initialStop);
      t.riskMinor = riskTicks > 0 ? Math.round(riskTicks * this.tickMinor * t.entryQty) : null;
    }
    if (t.riskMinor) {
      t.grossR = t.grossMinor / t.riskMinor;
      t.r = (t.grossMinor - t.costsMinor) / t.riskMinor;
    }
    this.trades.push(t);
    this.emit({
      type: 'trade_closed',
      step: this.stepIdx,
      trade: { ...t, fillIds: [...t.fillIds] },
    });
    this.afterTradeClosed(t);
  }

  private closePosition(
    reason: Extract<FillSource, 'flatten' | 'flatten_eod' | 'closeout' | 'session_end'>,
  ) {
    if (this.posQty === 0) return;
    const side: Side = this.posQty > 0 ? 'sell' : 'buy';
    this.executeAgainstBook(null, Math.abs(this.posQty), null, reason, side);
  }

  private chargeFlattenFee() {
    const fee = this.costs.forcedFlattenFee;
    const t = this.trades[this.trades.length - 1];
    if (fee > 0) {
      this.postCost('flatten_fee', 'fees:flatten', fee, 'Taxa de zeragem compulsória', t ?? null);
    }
  }

  // ─────────────────────── bracket / stops ────────────────────────

  private syncBracket(bracketId: string) {
    const members = [...this.orders.values()].filter((o) => o.bracketId === bracketId);
    const entry = members.find((o) => o.role === 'entry');
    const stop = members.find((o) => o.role === 'stop');
    const target = members.find((o) => o.role === 'target');
    if (!entry || !stop || !target) return;
    const exitFilled = stop.filled + target.filled;
    const open = entry.filled - exitFilled;
    const entryDone = !ACTIVE.has(entry.status);
    if (exitFilled > 0 && !entryDone) this.cancel(entry, 'bracket_exit');
    const entryFinished = !ACTIVE.has(entry.status);
    for (const child of [stop, target]) {
      if (!ACTIVE.has(child.status)) continue;
      if (open > 0) {
        const newQty = child.filled + open;
        const changed = newQty !== child.qty || child.status === 'held';
        child.qty = newQty;
        if (child.status === 'held') child.status = 'working';
        if (changed) {
          child.updatedStep = this.stepIdx;
          this.emitOrder(child);
        }
      } else if (entryFinished || exitFilled > 0) {
        this.cancel(child, 'oco');
      }
    }
  }

  /** Define o stop/alvo inicial do trade aberto a partir das ordens de saída ativas. */
  private refreshInitialStop() {
    const t = this.openTrade;
    if (!t || this.posQty === 0) return;
    const exitSide: Side = this.posQty > 0 ? 'sell' : 'buy';
    const active = [...this.orders.values()].filter(
      (o) => o.side === exitSide && (o.status === 'working' || o.status === 'held'),
    );
    if (t.initialStop === null) {
      const stops = active.filter(
        (o) =>
          (o.type === 'stop' || o.type === 'stop_limit' || o.type === 'trailing_stop') &&
          o.stop !== undefined,
      );
      if (stops.length > 0) {
        const nearest = stops.reduce((a, b) =>
          Math.abs(b.stop! - this.last) < Math.abs(a.stop! - this.last) ? b : a,
        );
        t.initialStop = nearest.stop!;
        t.stopAddedLate = this.stepIdx - t.openStep > LATE_STOP_SECONDS;
      }
    }
    if (t.initialTarget === null) {
      const targets = active.filter((o) => o.type === 'limit' && o.limit !== undefined);
      if (targets.length > 0) t.initialTarget = targets[0]!.limit!;
    }
  }

  private updateExcursions() {
    const t = this.openTrade;
    if (!t || this.posQty === 0) return;
    const exc = (this.last - t.avgEntry) * Math.sign(this.posQty);
    if (exc < t.mae) t.mae = exc;
    if (exc > t.mfe) t.mfe = exc;
  }

  // ─────────────────────── risco e margem ─────────────────────────

  private afterTradeClosed(t: Trade) {
    const r = this.risk;
    const loss = t.netAccountMinor < 0;
    let rs: RiskState = {
      ...this.riskState,
      consecutiveLosses: loss ? this.riskState.consecutiveLosses + 1 : 0,
      dailyR: this.riskState.dailyR + (t.r ?? 0),
    };
    const opening = this.config.openingBalanceMinor;
    const dailyPnl = this.cashAccount() - opening;
    const weekly = (this.config.weekToDatePnlMinor ?? 0) + dailyPnl;
    let lockReason: RiskState['reason'] = null;
    if (r.maxDailyLossPct !== null && dailyPnl <= -r.maxDailyLossPct * opening)
      lockReason = 'daily_loss';
    else if (r.maxDailyLossR !== null && rs.dailyR <= -r.maxDailyLossR) lockReason = 'daily_loss_r';
    else if (r.maxWeeklyLossPct !== null && weekly <= -r.maxWeeklyLossPct * opening)
      lockReason = 'weekly_loss';
    if (lockReason) {
      rs = { ...rs, status: 'locked', reason: lockReason, pausedUntil: null };
    } else if (
      rs.status !== 'locked' &&
      r.pauseAfterConsecutiveLosses !== null &&
      rs.consecutiveLosses >= r.pauseAfterConsecutiveLosses
    ) {
      rs = {
        ...rs,
        status: 'paused',
        reason: 'consecutive_losses',
        pausedUntil: this.stepIdx + r.pauseMinutes * 60,
        consecutiveLosses: 0,
      };
    }
    const changed = rs.status !== this.riskState.status || rs.reason !== this.riskState.reason;
    this.riskState = rs;
    if (changed) {
      this.emit({ type: 'risk', step: this.stepIdx, risk: { ...rs } });
      if (rs.status !== 'ok') {
        // cancela ordens que abririam posição; saídas continuam valendo
        for (const o of this.orders.values())
          if (ACTIVE.has(o.status) && !o.reduceOnly && this.isOpening(o.side, o.qty - o.filled))
            this.cancel(o, 'risk');
      }
    }
  }

  private cashAccount(): number {
    return this.ledger.balance('cash', this.config.accountCurrency);
  }

  private toAccountMid(minor: number): number {
    return Math.round(minor * midRate(this.spec.currency, this.config.accountCurrency, this.fx));
  }

  private unrealizedMinor(): number {
    let u = 0;
    const dir = Math.sign(this.posQty);
    for (const l of this.lots) u += (this.last - l.price) * l.qty * dir * this.tickMinor;
    return u;
  }

  private equityAccount(): number {
    return this.cashAccount() + this.toAccountMid(this.unrealizedMinor());
  }

  /** Margem exigida (moeda da conta) para |qty| ao preço `price` (ticks). */
  private marginRequirementAccount(absQty: number, price: number): number {
    let m: number;
    if (this.spec.kind === 'future') m = absQty * (this.spec.dayTradeMarginPerContract ?? 0);
    else if (this.spec.kind === 'stock') m = absQty * price * this.tickMinor;
    else m = (absQty * price * this.tickMinor) / (this.spec.maxLeverage ?? 1);
    return this.toAccountMid(m);
  }

  private checkMargin() {
    if (this.posQty === 0) {
      this.marginCallActive = false;
      return;
    }
    const used = this.marginRequirementAccount(Math.abs(this.posQty), this.last);
    if (used <= 0) return;
    const level = this.equityAccount() / used;
    if (this.spec.kind === 'cfd' && level <= 0.5) {
      this.emit({ type: 'closeout', step: this.stepIdx, marginLevel: level });
      this.cancelAll('closeout');
      this.closePosition('closeout');
      this.marginCallActive = false;
      return;
    }
    if (level < 1 && !this.marginCallActive) {
      this.marginCallActive = true;
      this.emit({ type: 'margin_call', step: this.stepIdx, marginLevel: level });
    } else if (level >= 1.05) {
      // histerese: só rearma o alerta depois de o nível voltar com folga acima de 100%
      this.marginCallActive = false;
    }
  }

  private applyProtection() {
    if (!this.protection) return;
    const cash = this.cashAccount();
    if (cash >= 0) return;
    this.ledger.post(this.stepIdx, 'negative_balance_protection', 'Proteção de saldo negativo', [
      { account: 'protection', currency: this.config.accountCurrency, amount: cash },
      { account: 'cash', currency: this.config.accountCurrency, amount: -cash },
    ]);
    this.emit({ type: 'negative_balance_protection', step: this.stepIdx, amountMinor: -cash });
  }

  // ───────────────────────── leitura ─────────────────────────────

  snapshot(): SessionSnapshot {
    const q = quoteAt(this.day, this.stepIdx);
    const cash = this.cashAccount();
    const unreal = this.unrealizedMinor();
    const equity = cash + this.toAccountMid(unreal);
    const used =
      this.posQty !== 0 ? this.marginRequirementAccount(Math.abs(this.posQty), this.last) : 0;
    let position: PositionView | null = null;
    const t = this.openTrade;
    if (this.posQty !== 0 && t) {
      const avg = this.lots.reduce((s, l) => s + l.price * l.qty, 0) / Math.abs(this.posQty);
      const riskTicks = t.initialStop !== null ? Math.abs(t.avgEntry - t.initialStop) : 0;
      position = {
        qty: this.posQty,
        avgPrice: avg,
        unrealizedMinor: unreal,
        unrealizedAccountMinor: this.toAccountMid(unreal),
        tradeId: t.id,
        r: riskTicks > 0 ? ((this.last - t.avgEntry) * Math.sign(this.posQty)) / riskTicks : null,
        mae: t.mae,
        mfe: t.mfe,
      };
    }
    return {
      step: this.stepIdx,
      totalSteps: this.day.totalSteps,
      flattenStep: this.flattenAt,
      status: this.sessionStatus,
      last: this.last,
      bid: q.bid,
      ask: q.ask,
      position,
      orders: [...this.orders.values()].filter((o) => ACTIVE.has(o.status)).map((o) => ({ ...o })),
      account: {
        currency: this.config.accountCurrency,
        openingMinor: this.config.openingBalanceMinor,
        cashMinor: cash,
        equityMinor: equity,
        dailyPnlMinor: equity - this.config.openingBalanceMinor,
        marginUsedMinor: used,
        freeMarginMinor: equity - used,
        marginLevel: used > 0 ? equity / used : null,
      },
      risk: { ...this.riskState },
      trades: this.trades.map((tr) => ({ ...tr, fillIds: [...tr.fillIds] })),
    };
  }

  /** Trade aberto (cópia), se houver. */
  currentTrade(): Trade | null {
    return this.openTrade ? { ...this.openTrade, fillIds: [...this.openTrade.fillIds] } : null;
  }

  private emitOrder(o: Order) {
    this.emit({ type: 'order', step: this.stepIdx, order: { ...o } });
  }

  private emit(e: EngineEvent) {
    this.events.push(e);
  }
}

function closeReasonFor(source: FillSource): CloseReason {
  switch (source) {
    case 'stop':
      return 'stop';
    case 'target':
      return 'target';
    case 'flatten':
      return 'flatten';
    case 'flatten_eod':
      return 'flatten_eod';
    case 'closeout':
      return 'closeout';
    case 'session_end':
      return 'session_end';
    default:
      return 'manual';
  }
}
