import { flattenStep, stepToVenueTime, type MarketDay } from '@yestrading/engine';
import { VENUES, type InstrumentSpec, type TradingPlan, type Violation } from '@yestrading/shared';
import { checkEntry } from './discipline';
import { DayScanner, signalOutcome, type SetupSignal, type SignalOutcome } from './scanner';

/** Setup do plano que apareceu e não foi operado, com o que aconteceu depois. */
export interface MissedSignal {
  sessionId: string;
  date: string;
  symbol: string;
  setupId: SetupSignal['setupId'];
  name: string;
  direction: SetupSignal['direction'];
  time: string;
  trigger: number;
  stop: number;
  target: number;
  rr: number;
  outcome: SignalOutcome;
}

export interface MissedSummary {
  count: number;
  /** Bateram o alvo / o stop / ainda abertos no fim do pregão (ou do que foi visto). */
  hits: number;
  stops: number;
  open: number;
  /** Soma em R dos encerrados (alvos e stops), sem custos: o que daria operar todos. */
  netR: number;
  /** Em ordem cronológica (até 10). */
  signals: MissedSignal[];
}

/** Regras do plano que fariam o sinal não valer (as de tamanho de posição ficam de fora). */
const PLAN_RULES = new Set<Violation>([
  'market_not_in_plan',
  'setup_not_in_plan',
  'rr_below_min',
  'opening_window',
  'closing_window',
  'avoid_window',
  'event_window',
  'over_max_trades',
]);

/** Depois de um sinal, entrar na mesma direção dentro deste prazo conta como "operou". */
const TAKEN_WITHIN_STEPS = 5 * 60;

export interface SessionForMissed {
  sessionId: string;
  date: string;
  day: MarketDay;
  spec: InstrumentSpec;
  /** Até onde o pregão andou (o aluno não viu o resto). */
  upToStep: number;
  trades: ReadonlyArray<{ direction: 'long' | 'short'; openStep: number; closeStep: number }>;
}

/**
 * Oportunidades perdidas de um pregão: sinais do scanner (sem olhar o futuro) que o próprio plano
 * permitiria, surgidos sem posição aberta e não operados. O resultado de cada um é medido só até
 * onde o pregão andou e entra inteiro (alvos e stops): operar todos nem sempre teria sido melhor.
 */
export function missedInSession(s: SessionForMissed, plan: TradingPlan): MissedSignal[] {
  const venue = VENUES[s.spec.venue];
  const flatten = flattenStep(venue);
  const calendar = s.day.calendar.map((e) => e.step);
  const out: MissedSignal[] = [];
  for (const sig of new DayScanner(s.day, s.spec).advance(s.upToStep)) {
    const inPosition = s.trades.some((t) => t.openStep <= sig.step && sig.step <= t.closeStep);
    const taken = s.trades.some(
      (t) =>
        t.direction === sig.direction &&
        t.openStep > sig.step &&
        t.openStep <= sig.step + TAKEN_WITHIN_STEPS,
    );
    if (inPosition || taken) continue;
    const tradeNumber = s.trades.filter((t) => t.openStep < sig.step).length + 1;
    const failing = checkEntry({
      plan,
      symbol: s.spec.symbol,
      entry: sig.trigger,
      stop: sig.stop,
      target: sig.target,
      riskAccountMinor: null,
      equityMinor: 0,
      checklist: { setupId: sig.setupId, reason: 'sinal do scanner', confidence: 3, emotion: null },
      step: sig.step,
      flattenStep: flatten,
      exchangeTime: stepToVenueTime(venue, sig.step).slice(0, 5),
      calendarSteps: calendar,
      tradeNumber,
    }).filter((i) => !i.ok && PLAN_RULES.has(i.id));
    if (failing.length) continue;
    out.push({
      sessionId: s.sessionId,
      date: s.date,
      symbol: s.spec.symbol,
      setupId: sig.setupId,
      name: sig.name,
      direction: sig.direction,
      time: sig.time,
      trigger: sig.trigger,
      stop: sig.stop,
      target: sig.target,
      rr: sig.rr,
      outcome: signalOutcome(s.day, s.spec, sig, s.upToStep),
    });
  }
  return out;
}

export function summarizeMissed(all: readonly MissedSignal[]): MissedSummary {
  const hits = all.filter((m) => m.outcome.result === 'alvo').length;
  const stops = all.filter((m) => m.outcome.result === 'stop').length;
  const netR = all.reduce((a, m) => a + (m.outcome.r ?? 0), 0);
  return {
    count: all.length,
    hits,
    stops,
    open: all.length - hits - stops,
    netR: Math.round(netR * 100) / 100,
    signals: all.slice(0, 10),
  };
}
