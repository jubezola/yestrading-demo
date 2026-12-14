import { INTERVAL_MS, type BotConfig } from '../config';
import { mirror, type Candle } from '../analysis/candles';
import { Analyzer, type Signal, type Step } from '../analysis/pullback';
import { obstacle } from '../analysis/zones';
import { Limits } from '../risk/limits';
import { fillPrice, planTrade, positionSize, type Direction } from '../risk/sizing';

export interface JournalEntry {
  /** Abertura da vela em que o facto aconteceu (ISO, UTC). */
  time: string;
  direction: Direction;
  kind: 'sinal' | 'rejeitado' | 'entrada' | 'saida';
  reason: string;
  entry?: number;
  stop?: number;
  target?: number;
  qty?: number;
  pnl?: number;
  r?: number;
}

export interface ClosedTrade {
  direction: Direction;
  openT: number;
  closeT: number;
  entry: number;
  exit: number;
  stop: number;
  target: number;
  qty: number;
  fees: number;
  pnl: number;
  /** Resultado líquido em múltiplos da perda planeada. */
  r: number;
  exitReason: 'alvo' | 'stop' | 'salto além do stop' | 'fim dos dados';
  equity: number;
}

export interface Position {
  direction: Direction;
  openT: number;
  entry: number;
  stop: number;
  target: number;
  qty: number;
  riskValue: number;
}

export interface Pending {
  direction: Direction;
  signal: Signal;
}

/**
 * Corretora simulada do bot. A mesma classe serve o backtest e a simulação ao vivo; não há
 * nenhum caminho de execução real. Uma posição de cada vez.
 */
export class Trader {
  readonly long: Analyzer;
  readonly short: Analyzer;
  readonly limits: Limits;
  readonly journal: JournalEntry[] = [];
  readonly trades: ClosedTrade[] = [];
  position: Position | null = null;
  pending: Pending | null = null;
  last: Candle | null = null;
  lastSteps: { compra: Step; venda: Step } | null = null;
  private cooldown = 0;
  private readonly interval: number;

  constructor(
    readonly config: BotConfig,
    /** Antes deste instante as velas só aquecem a análise (não se opera). */
    private readonly tradeFrom = 0,
  ) {
    this.long = new Analyzer(config.strategy);
    this.short = new Analyzer(config.strategy);
    this.limits = new Limits(config.capital, config.risk, config.timeZone);
    this.interval = INTERVAL_MS[config.market.interval];
  }

  private log(t: number, e: Omit<JournalEntry, 'time'>) {
    this.journal.push({ time: new Date(t).toISOString(), ...e });
  }

  onCandle(c: Candle): void {
    const prev = this.last;
    if (prev && c.t <= prev.t) throw new Error('Velas fora de ordem ou duplicadas.');
    if (prev && c.t - prev.t !== this.interval) this.onGap(c.t);
    this.last = c;
    this.limits.roll(c.t);

    if (this.pending) this.tryOpen(c);
    if (this.position) this.tryClose(c);

    const compra = this.long.step(c);
    const venda = this.short.step(mirror(c));
    this.lastSteps = { compra, venda };
    if (compra.signal) this.onSignal('compra', compra.signal, c);
    if (venda.signal) this.onSignal('venda', venda.signal, c);
    if (this.cooldown > 0) this.cooldown--;
  }

  private onGap(t: number) {
    this.long.reset();
    this.short.reset();
    if (this.pending) {
      this.log(t, {
        direction: this.pending.direction,
        kind: 'rejeitado',
        reason: 'buraco nos dados antes da entrada',
      });
      this.pending = null;
    }
    this.cooldown = this.config.cooldownAfterGap;
  }

  private onSignal(direction: Direction, signal: Signal, c: Candle) {
    if (c.t < this.tradeFrom) return;
    const reason = c.late
      ? 'dados em atraso'
      : this.cooldown > 0
        ? 'pouco depois de um buraco nos dados'
        : this.position || this.pending
          ? 'já há uma posição'
          : this.limits.blocked();
    if (reason) return this.log(c.t, { direction, kind: 'rejeitado', reason });
    this.pending = { direction, signal };
    this.log(c.t, {
      direction,
      kind: 'sinal',
      reason: `${signal.pattern} na zona; entra na próxima abertura`,
    });
  }

  private tryOpen(c: Candle) {
    const { direction, signal } = this.pending!;
    this.pending = null;
    const { strategy: p, market: m, risk } = this.config;
    const d = direction === 'compra' ? 1 : -1;
    // a análise da venda está em preços espelhados
    const stop = d * signal.stop;
    const reject = (reason: string, extra: Partial<JournalEntry> = {}) =>
      this.log(c.t, { direction, kind: 'rejeitado', reason, ...extra });
    // a vela da entrada chegou tarde: o bot não estava a correr na abertura
    if (c.late) return reject('dados em atraso');

    const plan = planTrade(direction, c.o, stop, p.minNetRR, m);
    if (!plan) return reject('a abertura já está além do stop', { entry: c.o, stop });
    const levels = { entry: plan.entry, stop, target: plan.target };
    if (plan.costRiskPct > p.maxCostRiskPct)
      return reject(`custo acima de ${p.maxCostRiskPct * 100}% do risco`, levels);
    const analyzer = d > 0 ? this.long : this.short;
    if (obstacle(analyzer.zones(), d * plan.entryRef, d * plan.target, signal.zone))
      return reject('há uma zona contrária antes do alvo', levels);
    const size = positionSize({
      capital: this.limits.state.equity,
      riskPct: risk.riskPct,
      lossPerUnit: plan.lossPerUnit,
      entry: plan.entry,
      maxLeverage: risk.maxLeverage,
      market: m,
    });
    if (!size.ok) return reject(size.reason, levels);
    const blocked = this.limits.blocked(size.riskValue);
    if (blocked) return reject(blocked, levels);
    this.position = {
      direction,
      openT: c.t,
      qty: size.qty,
      riskValue: size.riskValue,
      ...levels,
    };
    this.log(c.t, {
      direction,
      kind: 'entrada',
      reason: size.limitedByLeverage ? 'tamanho limitado pela alavancagem' : 'critérios cumpridos',
      qty: size.qty,
      ...levels,
    });
  }

  /** Vela que toca stop e alvo conta como stop; um salto além do stop executa na abertura. */
  private tryClose(c: Candle) {
    const pos = this.position!;
    const up = pos.direction === 'compra';
    const gapped = up ? c.o <= pos.stop : c.o >= pos.stop;
    if (gapped) return this.close(c.t, c.o, 'salto além do stop');
    if (up ? c.l <= pos.stop : c.h >= pos.stop) return this.close(c.t, pos.stop, 'stop');
    if (up ? c.h >= pos.target : c.l <= pos.target) return this.close(c.t, pos.target, 'alvo');
  }

  private close(t: number, price: number, exitReason: ClosedTrade['exitReason']) {
    const pos = this.position!;
    const m = this.config.market;
    const d = pos.direction === 'compra' ? 1 : -1;
    const exit = fillPrice(price, d > 0 ? 'sell' : 'buy', m);
    const fees = m.feePct * (pos.entry + exit) * pos.qty * m.pointValue;
    const pnl = (exit - pos.entry) * d * pos.qty * m.pointValue - fees;
    this.position = null;
    this.limits.close(pnl, exitReason === 'stop' || exitReason === 'salto além do stop');
    const r = pnl / pos.riskValue;
    this.trades.push({
      direction: pos.direction,
      openT: pos.openT,
      closeT: t,
      entry: pos.entry,
      exit,
      stop: pos.stop,
      target: pos.target,
      qty: pos.qty,
      fees,
      pnl,
      r,
      exitReason,
      equity: this.limits.state.equity,
    });
    this.log(t, { direction: pos.direction, kind: 'saida', reason: exitReason, pnl, r });
  }

  /** Fim do backtest: fecha o que estiver aberto no último fecho. */
  finish(): void {
    if (this.position && this.last) this.close(this.last.t, this.last.c, 'fim dos dados');
    this.pending = null;
  }
}
