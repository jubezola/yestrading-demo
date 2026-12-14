import { sideAllowed, type StackVerdict, type TradeSide } from '@yestrading/engine';
import {
  VIOLATION_LABELS,
  type Checklist,
  type TradingPlan,
  type Violation,
} from '@yestrading/shared';

/** Contexto de uma entrada (antes de enviar ou no momento do trade). Tempos no relógio da sessão. */
export interface EntryContext {
  plan: TradingPlan;
  symbol: string;
  /** Preço de entrada, stop e alvo (decimais). */
  entry: number;
  stop: number | null;
  target: number | null;
  /** Risco da entrada na moeda da conta e patrimônio no momento. */
  riskAccountMinor: number | null;
  equityMinor: number;
  checklist: Checklist | null;
  /** Passo da entrada (segundos desde a abertura) e passo da zeragem. */
  step: number;
  flattenStep: number;
  /** Horário da bolsa no momento da entrada, HH:MM. */
  exchangeTime: string;
  calendarSteps: readonly number[];
  /** Número deste trade no dia (1 = primeiro). */
  tradeNumber: number;
  /** Lado da entrada e leitura do stack de tempos gráficos no momento (quando disponíveis). */
  side?: TradeSide;
  stack?: Pick<StackVerdict, 'allowed' | 'title'> | null;
}

export interface CheckItem {
  id: Violation;
  ok: boolean;
  /** Texto do item como pergunta de checklist. */
  label: string;
  detail?: string;
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/**
 * Regras do plano avaliadas numa entrada. Usada na revisão pré-trade (checklist) e,
 * com os dados reais do trade, para medir a aderência no diário.
 */
export function checkEntry(c: EntryContext): CheckItem[] {
  const p = c.plan;
  const items: CheckItem[] = [];
  const add = (id: Violation, ok: boolean, label: string, detail?: string) =>
    items.push({ id, ok, label, ...(detail ? { detail } : {}) });

  add(
    'no_stop',
    c.stop !== null,
    'Stop definido',
    c.stop === null ? 'Sem stop não há R nem risco controlado.' : undefined,
  );
  if (c.stop !== null && c.target !== null) {
    const rr = Math.abs(c.target - c.entry) / Math.abs(c.entry - c.stop);
    add(
      'rr_below_min',
      rr + 1e-9 >= p.minRR,
      `R:R de pelo menos ${p.minRR.toLocaleString('pt-BR')}`,
      `R:R desta entrada: ${rr.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}`,
    );
  }
  if (c.riskAccountMinor !== null) {
    const limit = p.riskPerTradePct * c.equityMinor;
    add(
      'risk_above_plan',
      c.riskAccountMinor <= limit * 1.05,
      `Risco até ${(p.riskPerTradePct * 100).toLocaleString('pt-BR')}% do patrimônio`,
    );
  }
  add('market_not_in_plan', p.markets.includes(c.symbol), 'Instrumento está no plano');
  if (p.followTimeframeStack && c.side && c.stack)
    add(
      'against_timeframes',
      sideAllowed(c.stack, c.side),
      `${c.side === 'long' ? 'Compra' : 'Venda'} a favor dos tempos maiores (1D e 4H)`,
      c.stack.title,
    );
  if (p.disciplineMode) add('checklist_missing', c.checklist !== null, 'Checklist preenchido');
  if (c.checklist) {
    add('setup_not_in_plan', p.setups.includes(c.checklist.setupId), 'Setup faz parte do plano');
    // sem consentimento do registro emocional (SaaS) não há emoção para checar
    if (c.checklist.emotion !== null)
      add(
        'blocked_emotion',
        !p.blockedEmotions.includes(c.checklist.emotion),
        'Estado emocional permitido pelo plano',
      );
  }
  const minute = c.step / 60;
  add(
    'opening_window',
    minute >= p.avoidFirstMinutes,
    `Fora dos primeiros ${p.avoidFirstMinutes} min do pregão`,
  );
  add(
    'closing_window',
    c.step <= c.flattenStep - p.avoidLastMinutes * 60,
    `Fora dos últimos ${p.avoidLastMinutes} min antes da zeragem`,
  );
  const t = toMin(c.exchangeTime);
  const inWindow = p.avoidWindows.find((w) => t >= toMin(w.start) && t < toMin(w.end));
  if (p.avoidWindows.length)
    add(
      'avoid_window',
      !inWindow,
      'Fora das janelas proibidas',
      inWindow ? `${inWindow.start}–${inWindow.end}` : undefined,
    );
  const near = c.calendarSteps.find((s) => Math.abs(s - c.step) <= p.eventBufferMinutes * 60);
  add('event_window', near === undefined, `Longe de eventos (±${p.eventBufferMinutes} min)`);
  if (p.maxTradesPerDay !== null)
    add(
      'over_max_trades',
      c.tradeNumber <= p.maxTradesPerDay,
      `No máximo ${p.maxTradesPerDay} trades no dia`,
    );
  return items;
}

/** Violações de um trade já feito: regras de entrada + stop colocado tarde. */
export function evaluateAdherence(c: EntryContext, trade: { stopAddedLate: boolean }): Violation[] {
  const v = checkEntry(c)
    .filter((i) => !i.ok)
    .map((i) => i.id);
  if (trade.stopAddedLate && c.stop !== null) v.push('stop_late');
  return v;
}

export function violationText(v: Violation): string {
  return VIOLATION_LABELS[v];
}
