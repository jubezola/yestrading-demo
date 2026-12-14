import { z } from 'zod';

/**
 * Preferências de execução do usuário. Limites de risco e regras de disciplina ficam no plano
 * de trading (`plan.ts`), que é a fonte única desses valores.
 */
export const userSettingsSchema = z.object({
  /** Pede confirmação antes de enviar ordens (boleta, DOM e atalhos). */
  confirmOrders: z.boolean().default(false),
  sounds: z.boolean().default(false),
  hotkeys: z
    .object({
      buy: z.string().max(20).default('b'),
      sell: z.string().max(20).default('s'),
      flatten: z.string().max(20).default('z'),
      cancelAll: z.string().max(20).default('c'),
    })
    .default({ buy: 'b', sell: 's', flatten: 'z', cancelAll: 'c' }),
});

export type UserSettings = z.infer<typeof userSettingsSchema>;

export const DEFAULT_SETTINGS: UserSettings = userSettingsSchema.parse({});
