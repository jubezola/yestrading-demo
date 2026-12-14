import { z } from 'zod';
import { INSTRUMENTS } from './instruments';
import { SETUP_IDS } from './playbook';

export const EMOTIONS = ['calm', 'anxious', 'fomo', 'revenge', 'tired'] as const;
export type Emotion = (typeof EMOTIONS)[number];
export const EMOTION_LABELS: Record<Emotion, string> = {
  calm: 'Calmo',
  anxious: 'Ansioso',
  fomo: 'FOMO',
  revenge: 'Vingança',
  tired: 'Cansado',
};

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const symbols = INSTRUMENTS.map((i) => i.symbol) as [string, ...string[]];

/**
 * Plano de trading estruturado. É a fonte dos limites de risco que a corretora aplica
 * e das regras que o app e o coach checam em cada trade.
 */
export const tradingPlanSchema = z.object({
  name: z.string().trim().min(1).max(60).default('Meu plano'),
  markets: z.array(z.enum(symbols)).min(1).default(['WINSIM', 'LISSIM']),
  setups: z
    .array(z.enum(SETUP_IDS))
    .min(1)
    .default([...SETUP_IDS]),
  /** Risco por trade (fração do patrimônio). */
  riskPerTradePct: z.number().min(0.0005).max(0.05).default(0.01),
  /** R:R mínimo entre alvo e stop. */
  minRR: z.number().min(0).max(20).default(1.5),
  maxDailyLossPct: z.number().min(0.001).max(1).nullable().default(0.02),
  maxDailyLossR: z.number().min(0.5).max(50).nullable().default(3),
  maxWeeklyLossPct: z.number().min(0.001).max(1).nullable().default(0.05),
  maxTradesPerDay: z.number().int().min(1).max(500).nullable().default(10),
  pauseAfterConsecutiveLosses: z.number().int().min(1).max(20).nullable().default(3),
  pauseMinutes: z.number().int().min(1).max(240).default(15),
  /** Não operar nos primeiros N minutos do pregão. */
  avoidFirstMinutes: z.number().int().min(0).max(120).default(5),
  /** Não abrir trade nos últimos N minutos antes da zeragem. */
  avoidLastMinutes: z.number().int().min(0).max(240).default(15),
  /** Janelas proibidas no horário da bolsa (ex.: almoço). */
  avoidWindows: z
    .array(z.object({ start: hhmm, end: hhmm }))
    .max(10)
    .default([]),
  /** Janela proibida em volta de eventos do calendário (± minutos). */
  eventBufferMinutes: z.number().int().min(0).max(60).default(2),
  /** Estados emocionais em que o plano manda não operar. */
  blockedEmotions: z.array(z.enum(EMOTIONS)).default(['fomo', 'revenge']),
  /**
   * Stack de tempos gráficos: só operar no lado que 1D e 4H permitem (conflito entre eles = não
   * operar). Entrada contra o stack vira violação no diário.
   */
  followTimeframeStack: z.boolean().default(true),
  /** Modo disciplina: checklist pré-trade obrigatório para abrir posição. */
  disciplineMode: z.boolean().default(true),
});

export type TradingPlan = z.infer<typeof tradingPlanSchema>;
export const DEFAULT_PLAN: TradingPlan = tradingPlanSchema.parse({});

/** Checklist pré-trade anexado à ordem de entrada. */
export const checklistSchema = z.object({
  setupId: z.enum(SETUP_IDS),
  reason: z.string().trim().min(3).max(280),
  confidence: z.number().int().min(1).max(5),
  /** `null` quando o aluno não consentiu o registro do estado emocional (SaaS). */
  emotion: z.enum(EMOTIONS).nullable(),
});
export type Checklist = z.infer<typeof checklistSchema>;
