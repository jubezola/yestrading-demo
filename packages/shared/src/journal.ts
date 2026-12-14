import { z } from 'zod';
import { EMOTIONS } from './plan';
import { SETUP_IDS } from './playbook';

export const VIOLATIONS = [
  'no_stop',
  'stop_late',
  'risk_above_plan',
  'rr_below_min',
  'market_not_in_plan',
  'setup_not_in_plan',
  'checklist_missing',
  'blocked_emotion',
  'opening_window',
  'closing_window',
  'avoid_window',
  'event_window',
  'over_max_trades',
  'against_timeframes',
] as const;
export type Violation = (typeof VIOLATIONS)[number];

export const VIOLATION_LABELS: Record<Violation, string> = {
  no_stop: 'Entrou sem stop',
  stop_late: 'Stop colocado depois da entrada',
  risk_above_plan: 'Risco acima do plano',
  rr_below_min: 'R:R abaixo do mínimo do plano',
  market_not_in_plan: 'Instrumento fora do plano',
  setup_not_in_plan: 'Setup fora do plano',
  checklist_missing: 'Sem checklist pré-trade',
  blocked_emotion: 'Operou num estado emocional que o plano bloqueia',
  opening_window: 'Entrou nos primeiros minutos do pregão',
  closing_window: 'Entrou perto da zeragem',
  avoid_window: 'Entrou numa janela proibida do plano',
  event_window: 'Entrou colado a um evento do calendário',
  over_max_trades: 'Passou do número de trades do plano',
  against_timeframes: 'Operou contra os tempos maiores (1D/4H)',
};

/** Registro do diário: um trade (ida e volta) com contexto, checklist e aderência ao plano. */
export const journalRecordSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  tradeId: z.string(),
  accountId: z.string(),
  accountCurrency: z.enum(['BRL', 'EUR', 'USD']),
  symbol: z.string(),
  instrumentCurrency: z.enum(['BRL', 'EUR', 'USD']),
  venueId: z.string(),
  seed: z.string(),
  direction: z.enum(['long', 'short']),
  openAt: z.number(),
  closeAt: z.number(),
  durationSec: z.number(),
  /** Hora decimal e dia da semana no fuso da bolsa (0 = domingo). */
  exchangeHour: z.number(),
  exchangeWeekday: z.number().int().min(0).max(6),
  entryQty: z.number(),
  avgEntry: z.number(),
  avgExit: z.number(),
  initialStop: z.number().nullable(),
  initialTarget: z.number().nullable(),
  stopAddedLate: z.boolean(),
  /** Bruto e custos convertidos à moeda da conta pelo câmbio médio (aproximação para métricas). */
  grossAccountMinor: z.number(),
  costsAccountMinor: z.number(),
  /** Líquido exato na moeda da conta (soma dos lançamentos do ledger). */
  netAccountMinor: z.number(),
  riskAccountMinor: z.number().nullable(),
  r: z.number().nullable(),
  grossR: z.number().nullable(),
  maeR: z.number().nullable(),
  mfeR: z.number().nullable(),
  maePoints: z.number(),
  mfePoints: z.number(),
  closeReason: z.string().nullable(),
  setupId: z.enum(SETUP_IDS).nullable(),
  reason: z.string().nullable(),
  confidence: z.number().int().min(1).max(5).nullable(),
  emotion: z.enum(EMOTIONS).nullable(),
  violations: z.array(z.enum(VIOLATIONS)),
  adherent: z.boolean(),
  lesson: z.string(),
  screenshots: z.object({ entry: z.boolean(), exit: z.boolean() }),
});
export type JournalRecord = z.infer<typeof journalRecordSchema>;

export const journalPatchSchema = z.object({
  lesson: z.string().max(2000),
});

export const screenshotUploadSchema = z.object({
  sessionId: z.string().regex(/^ses_[a-z0-9-]{1,40}$/),
  tradeId: z.string().regex(/^T\d{1,6}$/),
  kind: z.enum(['entry', 'exit']),
  /** PNG em data URL, até ~2,5 MB. */
  dataUrl: z
    .string()
    .max(3_500_000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/),
});
