import {
  VENUES,
  midRate,
  zonedParts,
  type Checklist,
  type JournalRecord,
  type TradingPlan,
} from '@yestrading/shared';
import {
  stackAt,
  stepToVenueTime,
  type MarketHistory,
  type SimSession,
  type Trade,
} from '@yestrading/engine';
import { evaluateAdherence } from '@yestrading/coach';
import { tradeToDto } from './dto';

export interface JournalContext {
  sessionId: string;
  accountId: string;
  seed: string;
  openEpochMs: number;
  plan: TradingPlan;
  /** Checklist anexado a cada ordem de entrada. */
  checklists: ReadonlyMap<string, Checklist>;
  /** Pregões anteriores do stack de tempos gráficos (sem eles, a regra do stack não é avaliada). */
  history?: MarketHistory;
}

/**
 * Monta o registro do diário de um trade fechado: dados, resultado, contexto,
 * checklist e aderência ao plano (avaliada com as regras do coach).
 */
export function buildJournalRecord(
  sim: SimSession,
  trade: Trade,
  ctx: JournalContext,
): Omit<JournalRecord, 'lesson' | 'screenshots'> {
  const spec = sim.spec;
  const venue = VENUES[spec.venue];
  const dto = tradeToDto(trade, spec);
  const fx = midRate(spec.currency, sim.config.accountCurrency);
  const openAt = ctx.openEpochMs + trade.openStep * 1000;
  const closeStep = trade.closeStep ?? trade.openStep;
  const closeAt = ctx.openEpochMs + closeStep * 1000;
  const z = zonedParts(openAt, venue.timeZone);

  // checklist da ordem que abriu o trade (primeira execução)
  const firstFill = sim.fills.find((f) => f.id === trade.fillIds[0]);
  const checklist = firstFill?.orderId ? (ctx.checklists.get(firstFill.orderId) ?? null) : null;

  // patrimônio aproximado na entrada: abertura + líquido dos trades fechados antes dela
  const before = sim.trades.filter(
    (t) => t.closeStep !== null && t.closeStep <= trade.openStep && t.id !== trade.id,
  );
  const equityAtEntry =
    sim.config.openingBalanceMinor + before.reduce((a, t) => a + t.netAccountMinor, 0);
  const tradeNumber = Number(trade.id.slice(1));
  const riskAccountMinor = trade.riskMinor !== null ? Math.round(trade.riskMinor * fx) : null;

  const violations = evaluateAdherence(
    {
      plan: ctx.plan,
      symbol: spec.symbol,
      entry: dto.avgEntry,
      stop: dto.initialStop,
      target: dto.initialTarget,
      riskAccountMinor,
      equityMinor: equityAtEntry,
      checklist,
      step: trade.openStep,
      flattenStep: sim.snapshot().flattenStep,
      exchangeTime: stepToVenueTime(venue, trade.openStep).slice(0, 5),
      calendarSteps: sim.day.calendar.map((e) => e.step),
      tradeNumber,
      ...(ctx.history
        ? {
            side: trade.direction,
            stack: stackAt(sim.day, ctx.history, ctx.openEpochMs / 1000, trade.openStep),
          }
        : {}),
    },
    { stopAddedLate: trade.stopAddedLate },
  );

  return {
    id: `${ctx.sessionId}:${trade.id}`,
    sessionId: ctx.sessionId,
    tradeId: trade.id,
    accountId: ctx.accountId,
    accountCurrency: sim.config.accountCurrency,
    symbol: spec.symbol,
    instrumentCurrency: spec.currency,
    venueId: spec.venue,
    seed: ctx.seed,
    direction: trade.direction,
    openAt,
    closeAt,
    durationSec: closeStep - trade.openStep,
    exchangeHour: z.hour + z.minute / 60,
    exchangeWeekday: z.weekday,
    entryQty: trade.entryQty,
    avgEntry: dto.avgEntry,
    avgExit: dto.avgExit ?? dto.avgEntry,
    initialStop: dto.initialStop,
    initialTarget: dto.initialTarget,
    stopAddedLate: trade.stopAddedLate,
    grossAccountMinor: Math.round(trade.grossMinor * fx),
    costsAccountMinor: Math.round(trade.costsMinor * fx),
    netAccountMinor: trade.netAccountMinor,
    riskAccountMinor,
    r: trade.r,
    grossR: trade.grossR,
    maeR: dto.maeR,
    mfeR: dto.mfeR,
    maePoints: dto.maePoints,
    mfePoints: dto.mfePoints,
    closeReason: trade.closeReason,
    setupId: checklist?.setupId ?? null,
    reason: checklist?.reason ?? null,
    confidence: checklist?.confidence ?? null,
    emotion: checklist?.emotion ?? null,
    violations,
    adherent: violations.length === 0,
  };
}
