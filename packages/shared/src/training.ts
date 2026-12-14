import { z } from 'zod';
import { SETUP_IDS } from './playbook';

/** Cenários prontos do simulador (o motor implementa; ver engine/market/generator). */
export const SCENARIOS = [
  'auto',
  'trend_up',
  'trend_down',
  'range',
  'gap',
  'flash_crash',
  'news_day',
  'low_liquidity',
] as const;
export type Scenario = (typeof SCENARIOS)[number];

export const SCENARIO_LABELS: Record<Scenario, string> = {
  auto: 'Pregão normal (sorteado)',
  trend_up: 'Tendência de alta',
  trend_down: 'Tendência de baixa',
  range: 'Lateral',
  gap: 'Gap de abertura',
  flash_crash: 'Flash crash',
  news_day: 'Dia de notícia',
  low_liquidity: 'Baixa liquidez',
};

/** Treino: scanner de setups ligado e coach explicando. Prova: sem scanner. */
export const SESSION_MODES = ['treino', 'prova'] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

export const setupSignalSchema = z.object({
  id: z.string(),
  setupId: z.enum(SETUP_IDS),
  name: z.string(),
  direction: z.enum(['long', 'short']),
  step: z.number(),
  time: z.string(),
  trigger: z.number(),
  stop: z.number(),
  target: z.number(),
  rr: z.number(),
  text: z.string(),
});
export type SetupSignalDto = z.infer<typeof setupSignalSchema>;

// ───────────────────────────── estado de treino (REST) ─────────────────────────────

export const DRILL_IDS = ['orb_10', 'limit_only', 'no_first_5', 'stop_20'] as const;

export const propChallengeStartSchema = z.object({
  accountId: z.string().regex(/^acc_[a-z0-9]{1,20}$/),
  targetPct: z.number().min(0.01).max(0.3).default(0.06),
  dailyLossPct: z.number().min(0.005).max(0.1).default(0.02),
  maxDrawdownPct: z.number().min(0.01).max(0.2).default(0.04),
});

export const onboardingSchema = z.object({
  answers: z.array(z.number().int().min(0).max(9)).max(20),
});

export const quizSubmitSchema = z.object({
  answers: z.array(z.number().int().min(0).max(9)).max(20),
});

export const cardReviewSchema = z.object({ grade: z.number().int().min(0).max(5) });

/** Resumo exportável do desafio sincronizado (mesmo código do dia): ranking por processo. */
export const syncSummarySchema = z.object({
  v: z.literal(1),
  code: z.string().trim().min(1).max(40),
  symbol: z.string().min(1).max(12),
  name: z.string().trim().min(1).max(40),
  score: z.number().int().min(0).max(100),
  adherence: z.number().min(0).max(1),
  risk: z.number().min(0).max(1),
  discipline: z.number().min(0).max(1),
  trades: z.number().int().min(0).max(10_000),
  at: z.number(),
});
export type SyncSummary = z.infer<typeof syncSummarySchema>;
