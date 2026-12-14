import { zonedDate } from '@yestrading/shared';
import type { BotConfig } from './config';
import type { Candle } from './analysis/candles';
import { Trader, type ClosedTrade, type JournalEntry } from './exec/trader';
import { fillPrice } from './risk/sizing';

/** Velas antes do período, só para aquecer ATR, pivôs e zonas. */
const WARMUP = 600;
export const MIN_TRADES = 100;

export interface Summary {
  trades: number;
  wins: number;
  winRate: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  expectancyR: number | null;
  /** Intervalo de 95% da expectativa (aproximação normal). */
  expectancyCi: [number, number] | null;
  profitFactor: number | null;
  netPnl: number;
  longestLosingStreak: number;
  /** Acerto necessário para empatar com os ganhos e perdas médios observados. */
  breakevenWinRate: number | null;
}

export interface Metrics extends Summary {
  netPct: number;
  maxDrawdownPct: number;
  long: Summary;
  short: Summary;
  months: { month: string; trades: number; pnl: number }[];
  avgHoldHours: number | null;
  exits: Record<string, number>;
  rejections: Record<string, number>;
  signals: number;
  totalHaltAt: number | null;
  /** Distância do stop (fração do preço) nos sinais que chegaram à abertura. */
  stopDistance: { median: number; max: number } | null;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function summarize(trades: readonly ClosedTrade[]): Summary {
  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const rs = trades.map((t) => t.r);
  const e = mean(rs);
  let ci: [number, number] | null = null;
  if (e !== null && rs.length > 1) {
    const sd = Math.sqrt(rs.reduce((s, x) => s + (x - e) ** 2, 0) / (rs.length - 1));
    const half = (1.96 * sd) / Math.sqrt(rs.length);
    ci = [e - half, e + half];
  }
  const gain = wins.reduce((s, t) => s + t.pnl, 0);
  const loss = -losses.reduce((s, t) => s + t.pnl, 0);
  const avgWin = mean(wins.map((t) => t.pnl));
  const avgLoss = mean(losses.map((t) => t.pnl));
  let streak = 0;
  let longest = 0;
  for (const t of trades) {
    streak = t.pnl <= 0 ? streak + 1 : 0;
    longest = Math.max(longest, streak);
  }
  return {
    trades: trades.length,
    wins: wins.length,
    winRate: trades.length ? wins.length / trades.length : null,
    avgWin,
    avgLoss,
    expectancyR: e,
    expectancyCi: ci,
    profitFactor: loss > 0 ? gain / loss : null,
    netPnl: gain - loss,
    longestLosingStreak: longest,
    breakevenWinRate: avgWin !== null && avgLoss !== null ? -avgLoss / (avgWin - avgLoss) : null,
  };
}

/** Meses do período, mesmo os sem operações. */
function monthly(candles: readonly Candle[], trades: readonly ClosedTrade[], timeZone: string) {
  const month = (t: number) => zonedDate(t, timeZone).slice(0, 7);
  const map = new Map<string, { month: string; trades: number; pnl: number }>();
  for (let i = 0; i < candles.length; i += 96) {
    const m = month(candles[i]!.t);
    if (!map.has(m)) map.set(m, { month: m, trades: 0, pnl: 0 });
  }
  for (const t of trades) {
    const m = month(t.closeT);
    const row = map.get(m) ?? { month: m, trades: 0, pnl: 0 };
    row.trades++;
    row.pnl += t.pnl;
    map.set(m, row);
  }
  return [...map.values()].sort((a, b) => a.month.localeCompare(b.month));
}

const count = (entries: readonly JournalEntry[]) => {
  const out: Record<string, number> = {};
  for (const e of entries) out[e.reason] = (out[e.reason] ?? 0) + 1;
  return out;
};

export function metricsFor(trader: Trader, period: readonly Candle[], config: BotConfig): Metrics {
  const trades = trader.trades;
  let peak = config.capital;
  let dd = 0;
  let totalHaltAt: number | null = null;
  for (const t of trades) {
    peak = Math.max(peak, t.equity);
    dd = Math.max(dd, (peak - t.equity) / peak);
    if (totalHaltAt === null && (peak - t.equity) / peak >= config.risk.maxDrawdownPct)
      totalHaltAt = t.closeT;
  }
  const all = summarize(trades);
  const exits: Record<string, number> = {};
  for (const t of trades) exits[t.exitReason] = (exits[t.exitReason] ?? 0) + 1;
  const rejected = trader.journal.filter((e) => e.kind === 'rejeitado');
  const hours = mean(trades.map((t) => (t.closeT - t.openT) / 3_600_000));
  const stops = trader.journal
    .filter((e) => e.entry !== undefined && e.stop !== undefined)
    .map((e) => Math.abs(e.entry! - e.stop!) / e.entry!)
    .sort((a, b) => a - b);
  return {
    ...all,
    netPct: all.netPnl / config.capital,
    maxDrawdownPct: dd,
    long: summarize(trades.filter((t) => t.direction === 'compra')),
    short: summarize(trades.filter((t) => t.direction === 'venda')),
    months: monthly(period, trades, config.timeZone),
    avgHoldHours: hours,
    exits,
    rejections: count(rejected),
    signals:
      trader.journal.filter((e) => e.kind === 'sinal').length +
      rejected.filter((e) => e.entry === undefined && !e.reason.startsWith('buraco')).length,
    totalHaltAt,
    stopDistance: stops.length
      ? { median: stops[Math.floor((stops.length - 1) / 2)]!, max: stops.at(-1)! }
      : null,
  };
}

/** Comprar na primeira abertura e vender no último fecho, com os mesmos custos e sem alavancagem. */
export function buyAndHold(period: readonly Candle[], config: BotConfig) {
  const m = config.market;
  const entry = fillPrice(period[0]!.o, 'buy', m);
  const exit = fillPrice(period.at(-1)!.c, 'sell', m);
  const netPct = (exit - entry) / entry - (m.feePct * (entry + exit)) / entry;
  let peak = 0;
  let dd = 0;
  for (const c of period) {
    peak = Math.max(peak, c.c);
    dd = Math.max(dd, (peak - c.c) / peak);
  }
  return { netPct, maxDrawdownPct: dd };
}

/** Opera nas velas `[from, to)`; as anteriores só aquecem a análise. */
export function runBacktest(
  candles: readonly Candle[],
  config: BotConfig,
  from = 0,
  to = candles.length,
) {
  if (to - from < 2) throw new Error('Poucas velas para um backtest.');
  const trader = new Trader(config, candles[from]!.t);
  for (let i = Math.max(0, from - WARMUP); i < to; i++) trader.onCandle(candles[i]!);
  trader.finish();
  const period = candles.slice(from, to);
  return {
    trader,
    metrics: metricsFor(trader, period, config),
    hold: buyAndHold(period, config),
    start: period[0]!.t,
    end: period.at(-1)!.t,
    candles: period.length,
  };
}

export type BacktestResult = ReturnType<typeof runBacktest>;

export function verdict(m: Summary): string {
  if (m.trades < MIN_TRADES)
    return `INCONCLUSIVO (${m.trades} ${m.trades === 1 ? 'operação' : 'operações'}; são precisas ${MIN_TRADES})`;
  if (m.expectancyR! <= 0) return 'PERDE DINHEIRO neste período, com estes custos';
  if (m.expectancyCi && m.expectancyCi[0] <= 0)
    return 'SEM VANTAGEM DEMONSTRADA (a média é positiva, mas o intervalo inclui zero)';
  return 'POSITIVA NESTA AMOSTRA (não garante que continue)';
}

/** Cada parâmetro ±20% (inteiros mudam pelo menos 1) e todos os custos ×2. */
export function sensitivityVariants(config: BotConfig): { label: string; config: BotConfig }[] {
  const out: { label: string; config: BotConfig }[] = [];
  for (const [key, value] of Object.entries(config.strategy)) {
    for (const factor of [0.8, 1.2]) {
      let next = value * factor;
      if (
        Number.isInteger(value) &&
        !['strongRangeAtr', 'hammerWickBody', 'minNetRR'].includes(key)
      ) {
        next = Math.round(next);
        if (next === value) next = value + (factor < 1 ? -1 : 1);
        if (next < 1 || (key === 'zoneMinTouches' && next < 2)) continue;
      }
      out.push({
        label: `${key} = ${Number(next.toFixed(4))}`,
        config: { ...config, strategy: { ...config.strategy, [key]: next } },
      });
    }
  }
  const m = config.market;
  out.push({
    label: 'custos ×2',
    config: {
      ...config,
      market: {
        ...m,
        feePct: m.feePct * 2,
        spreadPct: m.spreadPct * 2,
        slippagePct: m.slippagePct * 2,
      },
    },
  });
  return out;
}
