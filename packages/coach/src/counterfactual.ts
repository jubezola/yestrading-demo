import { atr, buildBars, flattenStep, stepToVenueTime, venueTimeToStep } from '@yestrading/engine';
import type { MarketDay } from '@yestrading/engine';
import {
  VENUES,
  midRate,
  tickValueMinor,
  ticksToPriceFor,
  type Currency,
  type InstrumentSpec,
} from '@yestrading/shared';

/** Regras de saída alternativas, testadas sobre o caminho real do preço daquele pregão. */
export type CounterfactualRule =
  | { kind: 'original_bracket' }
  | { kind: 'plan_target'; minRR: number }
  | { kind: 'atr_stop'; mult: number; minRR: number }
  | { kind: 'atr_trail'; mult: number }
  | { kind: 'exit_at'; time: string };

export const COUNTERFACTUAL_LABELS: Record<CounterfactualRule['kind'], string> = {
  original_bracket: 'Respeitando o stop e o alvo iniciais, sem mexer',
  plan_target: 'Stop inicial e alvo no R:R mínimo do plano',
  atr_stop: 'Stop por ATR e alvo no R:R mínimo do plano',
  atr_trail: 'Stop móvel (trailing) por ATR',
  exit_at: 'Saindo num horário fixo',
};

/** Fatos do trade real necessários para os contrafactuais. */
export interface CounterfactualTrade {
  symbol: string;
  direction: 'long' | 'short';
  openStep: number;
  closeStep: number;
  entryQty: number;
  /** Preços decimais. */
  avgEntry: number;
  avgExit: number;
  initialStop: number | null;
  initialTarget: number | null;
  costsAccountMinor: number;
  netAccountMinor: number;
  riskAccountMinor: number | null;
  r: number | null;
  accountCurrency: Currency;
}

export interface CounterfactualResult {
  rule: CounterfactualRule;
  label: string;
  /** false quando a regra não se aplica (ex.: alvo do plano sem stop). */
  applicable: boolean;
  note?: string;
  exitTime: string | null;
  exitPrice: number | null;
  exitReason: 'stop' | 'alvo' | 'trailing' | 'horário' | 'zeragem' | null;
  stop: number | null;
  target: number | null;
  points: number | null;
  /** Líquido na moeda da conta, com os mesmos custos do trade real. */
  netAccountMinor: number | null;
  r: number | null;
  /** Diferença para o trade real (positivo = a regra teria sido melhor). */
  deltaAccountMinor: number | null;
  deltaR: number | null;
}

export const COUNTERFACTUAL_ASSUMPTIONS =
  'Stop executa no primeiro preço negociado além dele (inclui gap); alvo executa no preço do alvo; ' +
  'custos iguais aos do trade real; mesma quantidade; sem reentrada.';

const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Simula uma regra de saída sobre o caminho real do preço, a partir da entrada real.
 * Determinístico: usa o mesmo `MarketDay` que gerou o pregão.
 */
export function runCounterfactual(
  day: MarketDay,
  spec: InstrumentSpec,
  trade: CounterfactualTrade,
  rule: CounterfactualRule,
): CounterfactualResult {
  const venue = VENUES[spec.venue];
  const long = trade.direction === 'long';
  const dir = long ? 1 : -1;
  const toTicks = (p: number) => p / spec.tickSize;
  const entry = toTicks(trade.avgEntry);
  const end = Math.min(flattenStep(venue) || day.totalSteps - 1, day.totalSteps - 1);
  const atrAtEntry = (() => {
    const a = atr(buildBars(day, 60, trade.openStep), 14);
    const v = a[a.length - 1];
    return v !== undefined && Number.isFinite(v) ? v : null;
  })();

  const base: CounterfactualResult = {
    rule,
    label: COUNTERFACTUAL_LABELS[rule.kind],
    applicable: false,
    exitTime: null,
    exitPrice: null,
    exitReason: null,
    stop: null,
    target: null,
    points: null,
    netAccountMinor: null,
    r: null,
    deltaAccountMinor: null,
    deltaR: null,
  };

  let stop: number | null = trade.initialStop === null ? null : toTicks(trade.initialStop);
  let target: number | null = null;
  let trail: number | null = null;
  let exitStepLimit = end;

  switch (rule.kind) {
    case 'original_bracket':
      if (stop === null && trade.initialTarget === null)
        return { ...base, note: 'O trade não tinha stop nem alvo iniciais.' };
      target = trade.initialTarget === null ? null : toTicks(trade.initialTarget);
      break;
    case 'plan_target':
      if (stop === null) return { ...base, note: 'Sem stop inicial não há R para medir o alvo.' };
      target = entry + dir * rule.minRR * Math.abs(entry - stop);
      break;
    case 'atr_stop':
      if (atrAtEntry === null) return { ...base, note: 'ATR indisponível na entrada.' };
      stop = entry - dir * rule.mult * atrAtEntry;
      target = entry + dir * rule.minRR * rule.mult * atrAtEntry;
      break;
    case 'atr_trail':
      if (atrAtEntry === null) return { ...base, note: 'ATR indisponível na entrada.' };
      trail = rule.mult * atrAtEntry;
      if (stop === null) stop = entry - dir * trail;
      break;
    case 'exit_at': {
      const s = venueTimeToStep(venue, rule.time);
      if (s === null || s <= trade.openStep)
        return { ...base, note: `O horário ${rule.time} não fica depois da entrada.` };
      exitStepLimit = Math.min(s, end);
      break;
    }
  }

  const initialStop = stop;
  let best = entry;
  let exitTicks: number | null = null;
  let exitStep = exitStepLimit;
  let reason: CounterfactualResult['exitReason'] = rule.kind === 'exit_at' ? 'horário' : 'zeragem';

  for (let s = trade.openStep + 1; s <= exitStepLimit; s++) {
    const p = day.last[s]!;
    if (stop !== null && (long ? p <= stop : p >= stop)) {
      exitTicks = p;
      exitStep = s;
      reason = trail !== null && stop !== initialStop ? 'trailing' : 'stop';
      break;
    }
    if (target !== null && (long ? p >= target : p <= target)) {
      exitTicks = target;
      exitStep = s;
      reason = 'alvo';
      break;
    }
    if (trail !== null) {
      if (long ? p > best : p < best) best = p;
      const candidate = best - dir * trail;
      if (stop === null || (long ? candidate > stop : candidate < stop)) stop = candidate;
    }
  }
  if (exitTicks === null) exitTicks = day.last[exitStep]!;

  const fx = midRate(spec.currency, trade.accountCurrency);
  const pointsTicks = (exitTicks - entry) * dir;
  const gross = Math.round(pointsTicks * tickValueMinor(spec) * trade.entryQty * fx);
  const net = gross - trade.costsAccountMinor;
  const riskMinor =
    trade.riskAccountMinor ??
    (initialStop === null
      ? null
      : Math.round(Math.abs(entry - initialStop) * tickValueMinor(spec) * trade.entryQty * fx));
  const r = riskMinor ? round2(net / riskMinor) : null;
  const px = (t: number) => ticksToPriceFor(Math.round(t), spec);

  return {
    ...base,
    applicable: true,
    exitTime: stepToVenueTime(venue, exitStep).slice(0, 5),
    exitPrice: px(exitTicks),
    exitReason: reason,
    stop: initialStop === null ? null : px(initialStop),
    target: target === null ? null : px(target),
    points: Number((pointsTicks * spec.tickSize).toFixed(spec.priceDecimals)),
    netAccountMinor: net,
    r,
    deltaAccountMinor: net - trade.netAccountMinor,
    deltaR: r !== null && trade.r !== null ? round2(r - trade.r) : null,
  };
}

/** Conjunto padrão de contrafactuais de um trade. */
export function defaultCounterfactuals(
  day: MarketDay,
  spec: InstrumentSpec,
  trade: CounterfactualTrade,
  plan: { minRR: number },
): CounterfactualResult[] {
  const rules: CounterfactualRule[] = [
    { kind: 'original_bracket' },
    { kind: 'plan_target', minRR: plan.minRR },
    { kind: 'atr_trail', mult: 2 },
  ];
  if (trade.initialStop === null) rules.push({ kind: 'atr_stop', mult: 1.5, minRR: plan.minRR });
  return rules
    .map((r) => runCounterfactual(day, spec, trade, r))
    .filter((r) => r.applicable || r.rule.kind !== 'original_bracket');
}
