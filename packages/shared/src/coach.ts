import { z } from 'zod';

export const COACH_PROVIDERS = ['rules', 'ollama', 'openai_compat', 'anthropic'] as const;
export type CoachProvider = (typeof COACH_PROVIDERS)[number];

/** Pergunta ao coach, com o histórico recente da conversa. */
export const coachChatRequestSchema = z.object({
  question: z.string().trim().min(1).max(1000),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(6000) }))
    .max(20)
    .default([]),
  accountId: z
    .string()
    .regex(/^acc_[a-z0-9]{1,20}$/)
    .optional(),
});
export type CoachChatRequest = z.infer<typeof coachChatRequestSchema>;

export interface CoachStatusDto {
  provider: CoachProvider;
  active: CoachProvider;
  model: string | null;
  /** Os dados dos trades saem do PC. */
  remote: boolean;
  message: string;
}

/** Link de um trade citado na resposta (id do diário). */
export interface CoachRef {
  tradeId: string;
  journalId: string;
}

/** Eventos da resposta em streaming (NDJSON, uma linha por evento). */
export type CoachStreamEvent =
  | { type: 'start'; status: CoachStatusDto }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; args: Record<string, unknown> }
  | {
      type: 'final';
      mode: 'llm' | 'rules' | 'guardrail';
      text: string;
      replaced: boolean;
      notice: string | null;
      ungrounded: string[];
      toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
      refs: CoachRef[];
      usage: { inputTokens: number; outputTokens: number };
      costUsd: number | null;
    }
  | { type: 'error'; message: string };
