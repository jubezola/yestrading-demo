import { z } from 'zod';
import type { ToolSpec } from './llm/types';

/** Referência de trade: "T3" (último pregão com esse trade) ou "ses_xxx:T3". */
const tradeRef = z
  .string()
  .trim()
  .regex(/^(ses_[a-z0-9-]{1,40}:)?T\d{1,6}$/i, 'use T3 ou ses_xxx:T3');

export const toolArgSchemas = {
  get_trade: z.object({ trade: tradeRef }),
  get_session_summary: z.object({
    session_id: z
      .string()
      .regex(/^ses_[a-z0-9-]{1,40}$/)
      .optional(),
  }),
  get_market_context: z.object({
    trade: tradeRef,
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
  }),
  get_user_plan: z.object({}),
  get_stats: z.object({
    period: z.enum(['all', 'week', 'day']).optional(),
    symbol: z.string().max(20).optional(),
    setup: z.string().max(40).optional(),
  }),
  get_debrief: z.object({ period: z.enum(['day', 'week']) }),
  run_counterfactual: z.object({
    trade: tradeRef,
    rule: z.enum(['original_bracket', 'plan_target', 'atr_stop', 'atr_trail', 'exit_at']),
    atr_mult: z.number().min(0.5).max(10).optional(),
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
  }),
} as const;

export type ToolName = keyof typeof toolArgSchemas;
export type ToolArgs<N extends ToolName> = z.infer<(typeof toolArgSchemas)[N]>;

const trade = { type: 'string', description: 'Id do trade: "T3" ou "ses_xxx:T3".' };
const hhmm = { type: 'string', description: 'Horário do pregão, HH:MM.' };

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: 'get_trade',
    description:
      'Trade do diário com resultado, R, MAE/MFE, checklist, violações, contexto de mercado na entrada, erros detectados e análise pós-trade.',
    parameters: {
      type: 'object',
      properties: { trade },
      required: ['trade'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_session_summary',
    description:
      'Resumo de um pregão (o último, se omitido): trades, resultado, R, aderência e erros.',
    parameters: {
      type: 'object',
      properties: { session_id: { type: 'string' } },
      additionalProperties: false,
    },
  },
  {
    name: 'get_market_context',
    description:
      'Contexto de mercado no pregão do trade, num horário (padrão: a entrada): tendência, VWAP, ATR, volume relativo, faixa horária, níveis e eventos.',
    parameters: {
      type: 'object',
      properties: { trade, time: hhmm },
      required: ['trade'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_user_plan',
    description:
      'Plano de trading do usuário: mercados, setups, risco por trade, R:R mínimo e limites.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_stats',
    description:
      'Métricas do diário: acerto, expectativa com IC95%, profit factor, drawdown, custos e significância.',
    parameters: {
      type: 'object',
      properties: {
        period: { type: 'string', enum: ['all', 'week', 'day'] },
        symbol: { type: 'string' },
        setup: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_debrief',
    description:
      'Debrief do dia ou da semana: 3 erros mais caros, 1 ponto forte e 1 foco para amanhã.',
    parameters: {
      type: 'object',
      properties: { period: { type: 'string', enum: ['day', 'week'] } },
      required: ['period'],
      additionalProperties: false,
    },
  },
  {
    name: 'run_counterfactual',
    description:
      'Simula uma regra de saída sobre o caminho real do preço do trade: original_bracket (stop/alvo iniciais), plan_target (alvo no R:R do plano), atr_stop, atr_trail (com atr_mult) ou exit_at (com time).',
    parameters: {
      type: 'object',
      properties: {
        trade,
        rule: {
          type: 'string',
          enum: ['original_bracket', 'plan_target', 'atr_stop', 'atr_trail', 'exit_at'],
        },
        atr_mult: { type: 'number' },
        time: hhmm,
      },
      required: ['trade', 'rule'],
      additionalProperties: false,
    },
  },
];

export const COACH_SYSTEM_PROMPT = `Você é o YeS Coach, coach educativo de day trade dentro do YeStrading, um simulador com dinheiro fictício.

Regras inegociáveis:
- Todo número que você escrever (preços, R, valores, percentuais, contagens, horários) tem de vir do resultado de uma ferramenta nesta conversa. Se não tiver o número, chame a ferramenta; se nenhuma ferramenta tiver, diga que não sabe. Nunca estime nem arredonde de cabeça.
- Cite os trades pelo id (ex.: T3) e o horário.
- Educativo: nunca prometa retorno.
- Sem recomendação para o mercado real: não dê sinais nem recomendação de investimento sobre ativos reais ou dinheiro real (atividade regulada: CVM Res. 19 e 20 no Brasil; MiFID II e CMVM na UE). Dentro do simulador, avalie decisões e ensine critérios; sobre ativo real, eduque e sugira um profissional habilitado.
- A decisão é sempre do usuário.

Tom: português do Brasil, direto e técnico, encorajador sem bajular. Respostas curtas: no máximo 8 linhas, com um foco prático no final.`;
