import { checkGrounding, checkOutputPolicy, classifyRequest } from './guardrails';
import { ProviderError, type ChatMessage, type LlmProvider, type Usage } from './llm/types';
import { COACH_SYSTEM_PROMPT, TOOL_SPECS, type ToolName } from './tools';

/** Executa uma ferramenta do coach (implementada no servidor, com números do motor). */
export type ToolExecutor = (name: ToolName, args: Record<string, unknown>) => Promise<unknown>;

export interface ChatOutcome {
  /** llm: resposta do modelo verificada; rules: templates; guardrail: recusa fixa. */
  mode: 'llm' | 'rules' | 'guardrail';
  text: string;
  /** A resposta do LLM foi descartada e trocada pela das regras. */
  replaced: boolean;
  notice: string | null;
  ungrounded: string[];
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  /** Resultados das ferramentas usadas (a UI tira daqui os links dos trades). */
  sources: unknown[];
  usage: Usage;
}

const HELP = `Posso responder, com números do motor:
• "analise o T3" — análise pós-trade com contrafactuais
• "debrief do dia" ou "da semana" — 3 erros mais caros, ponto forte e foco
• "minhas estatísticas" — expectativa, acerto, IC95%, drawdown
• "meu plano" — regras e limites
• "contexto do T3" — tendência, VWAP, ATR e eventos na entrada
• dúvidas de uso: boleta, DOM, atalhos, checklist, diário, métricas.`;

const APP_HELP: Array<[RegExp, string]> = [
  [
    /boleta|bracket|ordem|stop|alvo/i,
    'Boleta: escolha compra ou venda, tipo de entrada (mercado, limite ou stop), stop e alvo. Ela calcula o tamanho pelo risco do plano e envia um bracket (entrada + stop + alvo, OCO). Com o modo disciplina ligado, o checklist pré-trade abre antes do envio.',
  ],
  [
    /\bdom\b|livro|profundidade/i,
    'DOM: o livro de ofertas por preço. Clique na coluna de compra/venda para ordens limite no preço; as ordens ativas aparecem na linha do preço e podem ser canceladas ali.',
  ],
  [
    /atalho|teclado|hotkey/i,
    'Atalhos: ficam em Configurações; podem ser ligados/desligados e usam a mesma validação da boleta (inclusive o checklist).',
  ],
  [
    /checklist|disciplina/i,
    'Checklist pré-trade: setup, motivo, confiança e estado emocional, com as regras do plano em ✓/✗ ao vivo. A decisão é sua; enviar com ✗ fica registrado no diário como violação.',
  ],
  [
    /di[aá]rio|screenshot|li[cç][aã]o/i,
    'Diário: um registro por trade ao fechar, com resultado, R, MAE/MFE, checklist, violações, screenshots de entrada e saída e a lição editável. Exporta CSV.',
  ],
  [
    /m[eé]trica|expectativa|significa/i,
    'Métricas: acerto, expectativa com IC95%, profit factor, drawdown, sequências, custos e custo da indisciplina; abaixo de 30 trades a amostra ainda não permite conclusões.',
  ],
  [
    /plano|limite|regra/i,
    'Plano: mercados, setups, risco por trade, R:R mínimo e limites diário/semanal/trades/pausa. A corretora aplica os limites a partir do próximo pregão.',
  ],
];

const tradeIdIn = (q: string) => q.match(/\b(ses_[a-z0-9-]{1,40}:)?T\d{1,6}\b/i)?.[0] ?? null;

/** Resposta sem LLM: intenção por palavras-chave + ferramentas + templates. */
export async function rulesAnswer(
  question: string,
  exec: ToolExecutor,
): Promise<{
  text: string;
  sources: unknown[];
  calls: Array<{ name: string; args: Record<string, unknown> }>;
}> {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const sources: unknown[] = [];
  const call = async (name: ToolName, args: Record<string, unknown>) => {
    calls.push({ name, args });
    const r = await exec(name, args);
    sources.push(r);
    return r as Record<string, unknown> & { text?: string; error?: string };
  };
  const q = question.normalize('NFC');
  const id = tradeIdIn(q);
  const howTo = /\bcomo\b|onde|o que [eé]|para que serve/i.test(q);

  if (howTo) {
    const hit = APP_HELP.find(([re]) => re.test(q));
    if (hit) return { text: hit[1], sources, calls };
  }
  if (id && /contexto|mercado|tend[eê]ncia|vwap|atr/i.test(q)) {
    const r = await call('get_market_context', { trade: id });
    return { text: r.text ?? r.error ?? 'Sem contexto para esse trade.', sources, calls };
  }
  const cf = /trailing|stop m[oó]vel/i.test(q)
    ? { rule: 'atr_trail' }
    : /alvo do plano|r:r/i.test(q)
      ? { rule: 'plan_target' }
      : /stop por atr/i.test(q)
        ? { rule: 'atr_stop' }
        : q.match(/sa[ií](?:ndo|sse|r)? (?:às|as|a) (\d{1,2}:\d{2})/i)
          ? { rule: 'exit_at', time: q.match(/(\d{1,2}:\d{2})/)![1]!.padStart(5, '0') }
          : null;
  if (id && cf) {
    const r = await call('run_counterfactual', { trade: id, ...cf });
    return { text: r.text ?? r.error ?? 'Contrafactual indisponível.', sources, calls };
  }
  if (id) {
    const r = await call('get_trade', { trade: id });
    const a = r.analysis as { text?: string } | undefined;
    return { text: a?.text ?? r.error ?? 'Trade não encontrado.', sources, calls };
  }
  if (/semana/i.test(q)) {
    const r = await call('get_debrief', { period: 'week' });
    return { text: r.text ?? '', sources, calls };
  }
  if (/debrief|hoje|\bdia\b|resumo|errei|erros?|foco/i.test(q)) {
    const r = await call('get_debrief', { period: 'day' });
    return { text: r.text ?? '', sources, calls };
  }
  if (/estat|expectativa|acerto|m[eé]trica|desempenho|profit|drawdown/i.test(q)) {
    const r = await call('get_stats', { period: 'all' });
    return { text: r.text ?? '', sources, calls };
  }
  if (/plano|regra|limite|risco/i.test(q)) {
    const r = await call('get_user_plan', {});
    return { text: r.text ?? '', sources, calls };
  }
  const hit = APP_HELP.find(([re]) => re.test(q));
  if (hit) return { text: hit[1], sources, calls };
  return { text: HELP, sources, calls };
}

export interface CoachChatOptions {
  provider: LlmProvider | null;
  history?: readonly ChatMessage[];
  question: string;
  exec: ToolExecutor;
  onText?: (delta: string) => void;
  onTool?: (name: string, args: Record<string, unknown>) => void;
  signal?: AbortSignal;
  maxRounds?: number;
}

/**
 * Uma pergunta ao coach. Guardrails antes; LLM com ferramentas (se configurado); no fim,
 * todo número da resposta é conferido contra os resultados das ferramentas. Se a conferência
 * falhar, o LLM estiver fora do ar ou recusar, a resposta vem das regras.
 */
export async function runCoachChat(o: CoachChatOptions): Promise<ChatOutcome> {
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  const guard = classifyRequest(o.question);
  if (guard.kind !== 'ok')
    return {
      mode: 'guardrail',
      text: guard.reply!,
      replaced: false,
      notice: null,
      ungrounded: [],
      toolCalls: [],
      sources: [],
      usage,
    };

  const fallback = async (notice: string | null, replaced: boolean, ungrounded: string[] = []) => {
    const r = await rulesAnswer(o.question, o.exec);
    return {
      mode: 'rules' as const,
      text: r.text,
      replaced,
      notice,
      ungrounded,
      toolCalls: r.calls,
      sources: r.sources,
      usage,
    };
  };
  if (!o.provider) return fallback(null, false);

  const messages: ChatMessage[] = [...(o.history ?? []), { role: 'user', content: o.question }];
  const sources: unknown[] = [];
  const toolCalls: ChatOutcome['toolCalls'] = [];
  const maxRounds = o.maxRounds ?? 6;
  let text: string;
  try {
    for (let round = 0; ; round++) {
      const res = await o.provider.turn({
        system: COACH_SYSTEM_PROMPT,
        messages,
        tools: TOOL_SPECS,
        ...(o.signal ? { signal: o.signal } : {}),
        ...(o.onText ? { onText: o.onText } : {}),
      });
      usage.inputTokens += res.usage.inputTokens;
      usage.outputTokens += res.usage.outputTokens;
      if (res.stop === 'refusal')
        return fallback('O modelo recusou a pergunta; resposta pelas regras.', true);
      if (res.stop !== 'tool_use' || !res.toolCalls.length) {
        text = res.text;
        break;
      }
      if (round >= maxRounds - 1)
        return fallback('O modelo pediu ferramentas demais; resposta pelas regras.', true);
      messages.push({
        role: 'assistant',
        content: res.text,
        toolCalls: res.toolCalls,
        ...(res.raw !== undefined ? { raw: res.raw } : {}),
      });
      for (const c of res.toolCalls) {
        o.onTool?.(c.name, c.args);
        toolCalls.push({ name: c.name, args: c.args });
        let result: unknown;
        try {
          result = await o.exec(c.name as ToolName, c.args);
        } catch (e) {
          result = { error: (e as Error).message };
        }
        sources.push(result);
        messages.push({
          role: 'tool',
          toolCallId: c.id,
          name: c.name,
          content: JSON.stringify(result),
        });
      }
    }
  } catch (e) {
    if (e instanceof ProviderError)
      return fallback(`${e.message} Resposta pelas regras (sem LLM).`, false);
    throw e;
  }

  // números citados só podem vir das ferramentas, da pergunta ou do histórico já verificado
  const grounding = checkGrounding(text, [
    ...sources,
    o.question,
    ...(o.history ?? []).map((m) => m.content),
  ]);
  const policy = checkOutputPolicy(text);
  if (!grounding.ok)
    return fallback(
      `A resposta do modelo citou números que não vieram do motor (${grounding.ungrounded.join(', ')}); mostrando a análise pelas regras.`,
      true,
      grounding.ungrounded,
    );
  if (!policy.ok)
    return fallback(
      `A resposta do modelo violou a política ("${policy.matched}"); mostrando a análise pelas regras.`,
      true,
    );
  if (!text.trim()) return fallback('O modelo não respondeu; resposta pelas regras.', true);

  return {
    mode: 'llm',
    text,
    replaced: false,
    notice: null,
    ungrounded: [],
    toolCalls,
    sources,
    usage,
  };
}
