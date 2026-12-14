import { z } from 'zod';
import { DRILL_IDS } from '@yestrading/shared';

/** Estado de treino guardado por usuário (validado ao ler e ao gravar). */
export const trainingStateSchema = z.object({
  onboarding: z
    .object({
      done: z.boolean(),
      level: z.enum(['iniciante', 'intermediário', 'avançado']).nullable(),
      at: z.number().nullable(),
    })
    .default({ done: false, level: null, at: null }),
  drills: z
    .array(
      z.object({
        id: z.enum(DRILL_IDS),
        startedAt: z.number(),
        completedAt: z.number().nullable(),
      }),
    )
    .default([]),
  challenge: z
    .object({
      accountId: z.string(),
      startedAt: z.number(),
      startBalanceMinor: z.number(),
      targetPct: z.number(),
      dailyLossPct: z.number(),
      maxDrawdownPct: z.number(),
    })
    .nullable()
    .default(null),
  curriculum: z
    .record(
      z.string(),
      z.object({
        best: z.number(),
        total: z.number(),
        attempts: z.number(),
        passedAt: z.number().nullable(),
      }),
    )
    .default({}),
});
export type TrainingState = z.infer<typeof trainingStateSchema>;
