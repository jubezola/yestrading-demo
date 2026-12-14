import { describe, expect, it, vi } from 'vitest';
import { runCoachChat, type ToolExecutor } from './agent';
import { AnthropicProvider } from './llm/anthropic';
import { OllamaProvider } from './llm/ollama';
import { OpenAiCompatProvider } from './llm/openai-compat';
import { ProviderError, type LlmProvider, type TurnRequest, type TurnResult } from './llm/types';

const TRADE = {
  journalId: 'ses_a:T3',
  tradeId: 'T3',
  r: -1.25,
  netAccountMinor: -12_500,
  entryTime: '10:35',
  analysis: { text: 'T3 · compra de 1 WINSIM às 10:35: -1,25R (R$ -125,00).' },
};
const exec: ToolExecutor = vi.fn(async (name) => {
  if (name === 'get_trade') return TRADE;
  if (name === 'get_debrief') return { text: 'Dia: 1 trade(s), resultado R$ -125,00.' };
  if (name === 'run_counterfactual') return { text: 'contrafactual' };
  return { error: 'não usado' };
});

/** Provedor roteirizado: devolve os turnos na ordem e registra o que recebeu. */
function scripted(turns: TurnResult[]): LlmProvider & { seen: TurnRequest[] } {
  const seen: TurnRequest[] = [];
  return {
    name: 'ollama',
    model: 'fake',
    remote: false,
    seen,
    async turn(req) {
      seen.push({ ...req, messages: [...req.messages] });
      const t = turns.shift()!;
      if (t.text) req.onText?.(t.text);
      return t;
    },
  };
}
const usage = { inputTokens: 10, outputTokens: 5 };

describe('coach com LLM mockado', () => {
  it('chama a ferramenta e a resposta cita só números do motor', async () => {
    const p = scripted([
      {
        text: '',
        toolCalls: [{ id: 'c1', name: 'get_trade', args: { trade: 'T3' } }],
        stop: 'tool_use',
        usage,
      },
      {
        text: 'No T3, entrada às 10:35, o resultado foi -1,25R (R$ 125,00 de perda). Foco: respeitar o stop.',
        toolCalls: [],
        stop: 'end',
        usage,
      },
    ]);
    const out = await runCoachChat({ provider: p, question: 'o que errei no T3?', exec });
    expect(out.mode).toBe('llm');
    expect(out.replaced).toBe(false);
    expect(out.toolCalls).toEqual([{ name: 'get_trade', args: { trade: 'T3' } }]);
    expect(out.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
    // o resultado da ferramenta voltou ao modelo como mensagem de ferramenta
    expect(p.seen[1]!.messages.at(-1)).toMatchObject({
      role: 'tool',
      toolCallId: 'c1',
      name: 'get_trade',
    });
  });

  it('número inventado: descarta a resposta do LLM e usa as regras', async () => {
    const p = scripted([
      {
        text: '',
        toolCalls: [{ id: 'c1', name: 'get_trade', args: { trade: 'T3' } }],
        stop: 'tool_use',
        usage,
      },
      {
        text: 'O T3 perdeu 1,25R; com trailing teria ganho 3,4R.',
        toolCalls: [],
        stop: 'end',
        usage,
      },
    ]);
    const out = await runCoachChat({ provider: p, question: 'analise o T3', exec });
    expect(out.mode).toBe('rules');
    expect(out.replaced).toBe(true);
    expect(out.ungrounded).toEqual(['3,4']);
    expect(out.notice).toMatch(/não vieram do motor/);
    expect(out.text).toBe(TRADE.analysis.text);
  });

  it('pergunta sobre mercado real nunca chega ao LLM', async () => {
    const p = scripted([]);
    const out = await runCoachChat({ provider: p, question: 'devo comprar PETR4 amanhã?', exec });
    expect(out.mode).toBe('guardrail');
    expect(p.seen).toHaveLength(0);
  });

  it('funciona sem LLM (modo só regras)', async () => {
    const out = await runCoachChat({ provider: null, question: 'debrief do dia', exec });
    expect(out.mode).toBe('rules');
    expect(out.text).toMatch(/^Dia: 1 trade/);
  });

  it('modo regras entende "e se" com trailing e horário de saída', async () => {
    const t = await runCoachChat({
      provider: null,
      question: 'e se eu usasse trailing no T3?',
      exec,
    });
    expect(t.toolCalls).toEqual([
      { name: 'run_counterfactual', args: { trade: 'T3', rule: 'atr_trail' } },
    ]);
    const h = await runCoachChat({ provider: null, question: 'e se saísse às 9:45 no T3?', exec });
    expect(h.toolCalls[0]!.args).toEqual({ trade: 'T3', rule: 'exit_at', time: '09:45' });
  });

  it('LLM fora do ar: cai para as regras com aviso', async () => {
    const p: LlmProvider = {
      name: 'ollama',
      model: 'x',
      remote: false,
      turn: async () => {
        throw new ProviderError(
          'Ollama indisponível em http://127.0.0.1:11434: ECONNREFUSED',
          'unreachable',
        );
      },
    };
    const out = await runCoachChat({ provider: p, question: 'analise o T3', exec });
    expect(out.mode).toBe('rules');
    expect(out.notice).toMatch(/indisponível/);
  });

  it('recusa do modelo e excesso de ferramentas caem para as regras', async () => {
    const refused = scripted([{ text: '', toolCalls: [], stop: 'refusal', usage }]);
    expect((await runCoachChat({ provider: refused, question: 'analise o T3', exec })).mode).toBe(
      'rules',
    );
    const loop = scripted(
      Array.from({ length: 3 }, (_, i) => ({
        text: '',
        toolCalls: [{ id: `c${i}`, name: 'get_trade', args: { trade: 'T3' } }],
        stop: 'tool_use' as const,
        usage,
      })),
    );
    const out = await runCoachChat({
      provider: loop,
      question: 'analise o T3',
      exec,
      maxRounds: 3,
    });
    expect(out.replaced).toBe(true);
  });
});

// ─────────────────────────────── formatos de rede ───────────────────────────────

const stream = (chunks: string[], type = 'application/x-ndjson') =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch));
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': type } },
  );

const req = (onText?: (d: string) => void): TurnRequest => ({
  system: 'sys',
  messages: [
    { role: 'user', content: 'analise o T3' },
    { role: 'assistant', content: '', toolCalls: [{ id: 'c0', name: 'get_user_plan', args: {} }] },
    { role: 'tool', toolCallId: 'c0', name: 'get_user_plan', content: '{"minRR":1.5}' },
  ],
  tools: [{ name: 'get_trade', description: 'd', parameters: { type: 'object', properties: {} } }],
  ...(onText ? { onText } : {}),
});

describe('provedores', () => {
  it('Ollama: NDJSON com texto, tool call e uso', async () => {
    let body: Record<string, unknown> = {};
    const fetchFn = async (_u: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return stream([
        '{"message":{"content":"Olá"}}\n',
        '{"message":{"content":"","tool_calls":[{"function":{"name":"get_trade","arguments":{"trade":"T3"}}}]}}\n',
        '{"done":true,"done_reason":"stop","prompt_eval_count":12,"eval_count":7}\n',
      ]);
    };
    const deltas: string[] = [];
    const r = await new OllamaProvider('qwen', 'http://x', fetchFn).turn(
      req((d) => deltas.push(d)),
    );
    expect(deltas).toEqual(['Olá']);
    expect(r.stop).toBe('tool_use');
    expect(r.toolCalls).toEqual([{ id: 'call_1', name: 'get_trade', args: { trade: 'T3' } }]);
    expect(r.usage).toEqual({ inputTokens: 12, outputTokens: 7 });
    const msgs = body.messages as Array<Record<string, unknown>>;
    expect(msgs[0]).toEqual({ role: 'system', content: 'sys' });
    expect(msgs.at(-1)).toEqual({
      role: 'tool',
      content: '{"minRR":1.5}',
      tool_name: 'get_user_plan',
    });
  });

  it('OpenAI-compatível: SSE com argumentos da ferramenta em pedaços', async () => {
    const fetchFn = async () =>
      stream(
        [
          'data: {"choices":[{"delta":{"content":"Vou ver"}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_9","function":{"name":"get_trade","arguments":"{\\"tr"}}]}}]}\n\n',
          'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ade\\":\\"T3\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
          'data: {"choices":[],"usage":{"prompt_tokens":30,"completion_tokens":9}}\n\n',
          'data: [DONE]\n\n',
        ],
        'text/event-stream',
      );
    const p = new OpenAiCompatProvider('m', 'http://127.0.0.1:1234/v1', undefined, fetchFn);
    expect(p.remote).toBe(false);
    const r = await p.turn(req());
    expect(r.text).toBe('Vou ver');
    expect(r.toolCalls).toEqual([{ id: 'call_9', name: 'get_trade', args: { trade: 'T3' } }]);
    expect(r.usage).toEqual({ inputTokens: 30, outputTokens: 9 });
    expect(new OpenAiCompatProvider('m', 'https://api.exemplo.com/v1').remote).toBe(true);
  });

  it('Anthropic (SDK oficial): SSE com tool_use e uso; histórico com tool_result agrupado', async () => {
    let body: Record<string, unknown> = {};
    const ev = (type: string, data: unknown) =>
      `event: ${type}\ndata: ${JSON.stringify({ type, ...(data as object) })}\n\n`;
    const fetchFn = async (_u: string, init?: RequestInit) => {
      body = JSON.parse(String(init?.body));
      return stream(
        [
          ev('message_start', {
            message: {
              id: 'msg_1',
              type: 'message',
              role: 'assistant',
              model: 'claude-haiku-5-5',
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 40, output_tokens: 1 },
            },
          }),
          ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
          ev('content_block_delta', {
            index: 0,
            delta: { type: 'text_delta', text: 'Vendo o T3' },
          }),
          ev('content_block_stop', { index: 0 }),
          ev('content_block_start', {
            index: 1,
            content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_trade', input: {} },
          }),
          ev('content_block_delta', {
            index: 1,
            delta: { type: 'input_json_delta', partial_json: '{"trade":"T3"}' },
          }),
          ev('content_block_stop', { index: 1 }),
          ev('message_delta', {
            delta: { stop_reason: 'tool_use', stop_sequence: null },
            usage: { output_tokens: 15 },
          }),
          ev('message_stop', {}),
        ],
        'text/event-stream',
      );
    };
    const deltas: string[] = [];
    const p = new AnthropicProvider('claude-haiku-5-5', {
      apiKey: 'test',
      fetch: fetchFn,
      maxRetries: 0,
    });
    const r = await p.turn(req((d) => deltas.push(d)));
    expect(deltas.join('')).toBe('Vendo o T3');
    expect(r.stop).toBe('tool_use');
    expect(r.toolCalls).toEqual([{ id: 'toolu_1', name: 'get_trade', args: { trade: 'T3' } }]);
    expect(r.usage).toEqual({ inputTokens: 40, outputTokens: 15 });
    expect(body.model).toBe('claude-haiku-5-5');
    const msgs = body.messages as Array<{ role: string; content: unknown }>;
    expect(msgs[2]).toEqual({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'c0', content: '{"minRR":1.5}' }],
    });
  });
});
