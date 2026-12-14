import { createRng } from '@yestrading/engine';
import {
  EMOTION_LABELS,
  PLAYBOOK,
  VIOLATIONS,
  type JournalRecord,
  type Violation,
} from '@yestrading/shared';
import { mean, significance, type Significance } from './stats';

/** Campos do diário usados nas métricas (subconjunto de JournalRecord, facilita testes). */
export type MetricTrade = Pick<
  JournalRecord,
  | 'tradeId'
  | 'symbol'
  | 'openAt'
  | 'durationSec'
  | 'exchangeHour'
  | 'exchangeWeekday'
  | 'grossAccountMinor'
  | 'costsAccountMinor'
  | 'netAccountMinor'
  | 'r'
  | 'maeR'
  | 'mfeR'
  | 'setupId'
  | 'emotion'
  | 'adherent'
  | 'violations'
>;

export interface Group {
  key: string;
  label: string;
  n: number;
  winRate: number;
  /** Média de R dos trades com stop definido (NaN se nenhum). */
  expectancyR: number;
  netMinor: number;
}

export interface Metrics {
  n: number;
  /** Trades com R definido (tinham stop). */
  nWithR: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  avgWinR: number;
  /** Perda média em R, em valor positivo. */
  avgLossR: number;
  avgWinMinor: number;
  avgLossMinor: number;
  expectancyR: number;
  expectancyMinor: number;
  /** IC95% da expectativa em R por bootstrap (percentis 2,5 e 97,5); null com menos de 2 trades. */
  ci95: [number, number] | null;
  profitFactor: number;
  totalNetMinor: number;
  totalGrossMinor: number;
  totalCostsMinor: number;
  avgCostMinor: number;
  /** Custos ÷ |resultado bruto| (quanto do bruto os custos comem). */
  costsPctOfGross: number;
  maxDrawdownR: number;
  maxDrawdownPct: number;
  longestLosingStreak: number;
  longestWinningStreak: number;
  significance: Significance;
  equityCurve: Array<{ i: number; tradeId: string; equityMinor: number; cumR: number }>;
  rHistogram: Array<{ from: number; to: number; count: number }>;
  maeMfe: Array<{ tradeId: string; maeR: number; mfeR: number; r: number }>;
  /** Mapa de calor por dia da semana × meia hora (horário da bolsa). */
  heatmap: Array<{ weekday: number; slot: number; n: number; avgR: number; netMinor: number }>;
  bySetup: Group[];
  byHour: Group[];
  byWeekday: Group[];
  bySymbol: Group[];
  byDuration: Group[];
  byEmotion: Group[];
  byAdherence: Group[];
  /** Custo da indisciplina: líquido e expectativa de quem seguiu × quem violou o plano. */
  discipline: { adherent: Group; violating: Group; deltaExpectancyR: number };
  violationCounts: Record<Violation, number>;
}

export interface MetricsOptions {
  startingEquityMinor: number;
  bootstrapSamples?: number;
  /** Seed do bootstrap: resultado reproduzível. */
  seed?: string;
}

const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const DURATIONS: Array<[string, string, number]> = [
  ['lt1', 'Menos de 1 min', 60],
  ['1to5', '1 a 5 min', 300],
  ['5to15', '5 a 15 min', 900],
  ['15to60', '15 a 60 min', 3600],
  ['gt60', 'Mais de 60 min', Infinity],
];

function group(key: string, label: string, ts: readonly MetricTrade[]): Group {
  const rs = ts.flatMap((t) => (t.r === null ? [] : [t.r]));
  return {
    key,
    label,
    n: ts.length,
    winRate: ts.length ? ts.filter((t) => t.netAccountMinor > 0).length / ts.length : NaN,
    expectancyR: rs.length ? mean(rs) : NaN,
    netMinor: ts.reduce((a, t) => a + t.netAccountMinor, 0),
  };
}

function groupBy(
  ts: readonly MetricTrade[],
  keyOf: (t: MetricTrade) => string,
  labelOf: (k: string) => string,
  order?: string[],
): Group[] {
  const map = new Map<string, MetricTrade[]>();
  for (const t of ts) {
    const k = keyOf(t);
    map.set(k, [...(map.get(k) ?? []), t]);
  }
  const keys = order ? order.filter((k) => map.has(k)) : [...map.keys()].sort();
  return keys.map((k) => group(k, labelOf(k), map.get(k)!));
}

/** Percentil com interpolação linear (p em [0,1]) sobre um vetor ordenado. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

/** IC95% da média por bootstrap de percentis, determinístico pela seed. */
export function bootstrapMeanCI(
  xs: readonly number[],
  samples = 2000,
  seed = 'bootstrap',
): [number, number] | null {
  if (xs.length < 2) return null;
  const rng = createRng(seed);
  const means: number[] = [];
  for (let b = 0; b < samples; b++) {
    let s = 0;
    for (let i = 0; i < xs.length; i++) s += xs[rng.int(0, xs.length - 1)]!;
    means.push(s / xs.length);
  }
  means.sort((a, b) => a - b);
  return [percentile(means, 0.025), percentile(means, 0.975)];
}

export function computeMetrics(trades: readonly MetricTrade[], opts: MetricsOptions): Metrics {
  const ts = [...trades].sort((a, b) => a.openAt - b.openAt);
  const n = ts.length;
  const winsT = ts.filter((t) => t.netAccountMinor > 0);
  const lossesT = ts.filter((t) => t.netAccountMinor < 0);
  const rs = ts.flatMap((t) => (t.r === null ? [] : [t.r]));
  const rOf = (xs: MetricTrade[]) => xs.flatMap((t) => (t.r === null ? [] : [t.r]));
  const grossPos = winsT.reduce((a, t) => a + t.netAccountMinor, 0);
  const grossNeg = -lossesT.reduce((a, t) => a + t.netAccountMinor, 0);
  const totalNet = ts.reduce((a, t) => a + t.netAccountMinor, 0);
  const totalGross = ts.reduce((a, t) => a + t.grossAccountMinor, 0);
  const totalCosts = ts.reduce((a, t) => a + t.costsAccountMinor, 0);

  // curva de capital, drawdowns e sequências
  let equity = opts.startingEquityMinor;
  let peakEq = equity;
  let maxDdPct = 0;
  let cumR = 0;
  let peakR = 0;
  let maxDdR = 0;
  let curLoss = 0;
  let curWin = 0;
  let maxLoss = 0;
  let maxWin = 0;
  const equityCurve: Metrics['equityCurve'] = [{ i: 0, tradeId: '', equityMinor: equity, cumR: 0 }];
  ts.forEach((t, i) => {
    equity += t.netAccountMinor;
    cumR += t.r ?? 0;
    peakEq = Math.max(peakEq, equity);
    peakR = Math.max(peakR, cumR);
    if (peakEq > 0) maxDdPct = Math.max(maxDdPct, (peakEq - equity) / peakEq);
    maxDdR = Math.max(maxDdR, peakR - cumR);
    if (t.netAccountMinor < 0) {
      curLoss++;
      curWin = 0;
    } else if (t.netAccountMinor > 0) {
      curWin++;
      curLoss = 0;
    } else {
      curLoss = 0;
      curWin = 0;
    }
    maxLoss = Math.max(maxLoss, curLoss);
    maxWin = Math.max(maxWin, curWin);
    equityCurve.push({ i: i + 1, tradeId: t.tradeId, equityMinor: equity, cumR });
  });

  // histograma de R em faixas de 0,5R
  const rHistogram: Metrics['rHistogram'] = [];
  if (rs.length) {
    const lo = Math.floor(Math.min(...rs) * 2) / 2;
    const hi = Math.max(lo + 0.5, Math.ceil(Math.max(...rs) * 2) / 2);
    for (let from = lo; from < hi && rHistogram.length < 60; from += 0.5) {
      const to = from + 0.5;
      const last = to >= hi;
      rHistogram.push({
        from,
        to,
        count: rs.filter((r) => r >= from && (last ? r <= to : r < to)).length,
      });
    }
  }

  // mapa de calor: dia da semana × meia hora
  const heat = new Map<string, MetricTrade[]>();
  for (const t of ts) {
    const slot = Math.floor(t.exchangeHour * 2) / 2;
    const k = `${t.exchangeWeekday}|${slot}`;
    heat.set(k, [...(heat.get(k) ?? []), t]);
  }
  const heatmap = [...heat.entries()]
    .map(([k, xs]) => {
      const [w, s] = k.split('|').map(Number);
      const g = group(k, k, xs);
      return { weekday: w!, slot: s!, n: g.n, avgR: g.expectancyR, netMinor: g.netMinor };
    })
    .sort((a, b) => a.weekday - b.weekday || a.slot - b.slot);

  const adherentT = ts.filter((t) => t.adherent);
  const violatingT = ts.filter((t) => !t.adherent);
  const adherent = group('adherent', 'Seguiu o plano', adherentT);
  const violating = group('violating', 'Violou o plano', violatingT);
  const violationCounts = Object.fromEntries(VIOLATIONS.map((v) => [v, 0])) as Record<
    Violation,
    number
  >;
  for (const t of ts) for (const v of t.violations) violationCounts[v]++;

  return {
    n,
    nWithR: rs.length,
    wins: winsT.length,
    losses: lossesT.length,
    breakeven: n - winsT.length - lossesT.length,
    winRate: n ? winsT.length / n : NaN,
    avgWinR: rOf(winsT).length ? mean(rOf(winsT)) : NaN,
    avgLossR: rOf(lossesT).length ? -mean(rOf(lossesT)) : NaN,
    avgWinMinor: winsT.length ? grossPos / winsT.length : NaN,
    avgLossMinor: lossesT.length ? grossNeg / lossesT.length : NaN,
    expectancyR: rs.length ? mean(rs) : NaN,
    expectancyMinor: n ? totalNet / n : NaN,
    ci95: bootstrapMeanCI(rs, opts.bootstrapSamples ?? 2000, opts.seed ?? 'yestrading-bootstrap'),
    profitFactor: grossNeg === 0 ? (grossPos > 0 ? Infinity : NaN) : grossPos / grossNeg,
    totalNetMinor: totalNet,
    totalGrossMinor: totalGross,
    totalCostsMinor: totalCosts,
    avgCostMinor: n ? totalCosts / n : NaN,
    costsPctOfGross: totalGross !== 0 ? totalCosts / Math.abs(totalGross) : NaN,
    maxDrawdownR: maxDdR,
    maxDrawdownPct: maxDdPct,
    longestLosingStreak: maxLoss,
    longestWinningStreak: maxWin,
    significance: significance(rs),
    equityCurve,
    rHistogram,
    maeMfe: ts.flatMap((t) =>
      t.maeR === null || t.mfeR === null || t.r === null
        ? []
        : [{ tradeId: t.tradeId, maeR: t.maeR, mfeR: t.mfeR, r: t.r }],
    ),
    heatmap,
    bySetup: groupBy(
      ts,
      (t) => t.setupId ?? 'none',
      (k) => PLAYBOOK.find((s) => s.id === k)?.name ?? 'Sem setup',
      [...PLAYBOOK.map((s) => s.id), 'none'],
    ),
    byHour: groupBy(
      ts,
      (t) => String(Math.floor(t.exchangeHour)).padStart(2, '0'),
      (k) => `${k}h`,
    ),
    byWeekday: groupBy(
      ts,
      (t) => String(t.exchangeWeekday),
      (k) => WEEKDAYS[Number(k)]!,
      ['1', '2', '3', '4', '5', '6', '0'],
    ),
    bySymbol: groupBy(
      ts,
      (t) => t.symbol,
      (k) => k,
    ),
    byDuration: groupBy(
      ts,
      (t) => DURATIONS.find(([, , max]) => t.durationSec < max)![0],
      (k) => DURATIONS.find(([key]) => key === k)![1],
      DURATIONS.map(([k]) => k),
    ),
    byEmotion: groupBy(
      ts,
      (t) => t.emotion ?? 'none',
      (k) => (k === 'none' ? 'Sem registro' : EMOTION_LABELS[k as keyof typeof EMOTION_LABELS]),
      ['calm', 'anxious', 'fomo', 'revenge', 'tired', 'none'],
    ),
    byAdherence: [adherent, violating].filter((g) => g.n > 0),
    discipline: {
      adherent,
      violating,
      deltaExpectancyR: adherent.expectancyR - violating.expectancyR,
    },
    violationCounts,
  };
}
