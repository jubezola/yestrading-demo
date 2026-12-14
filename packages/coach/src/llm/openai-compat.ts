import {
  ProviderError,
  readLines,
  type ChatMessage,
  type FetchLike,
  type LlmProvider,
  type ToolCall,
  type TurnRequest,
  type TurnResult,
} from './types';

interface Delta {
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
}

function toOpenAi(system: string, messages: readonly ChatMessage[]) {
  const out: Array<Record<string, unknown>> = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'assistant')
      out.push({
        role: 'assistant',
        content: m.content || null,
        ...(m.toolCalls?.length
          ? {
              tool_calls: m.toolCalls.map((c) => ({
                id: c.id,
                type: 'function',
                function: { name: c.name, arguments: JSON.stringify(c.args) },
              })),
            }
          : {}),
      });
    else if (m.role === 'tool')
      out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content });
    else out.push({ role: 'user', content: m.content });
  }
  return out;
}

/**
 * Servidor compatível com a API de chat da OpenAI (LM Studio, llama.cpp server, vLLM…),
 * em `OPENAI_COMPAT_URL`. Por padrão local; se a URL for remota, os dados saem do PC.
 */
export class OpenAiCompatProvider implements LlmProvider {
  readonly name = 'openai_compat' as const;
  readonly remote: boolean;

  constructor(
    readonly model: string,
    private readonly url = 'http://127.0.0.1:1234/v1',
    private readonly apiKey: string | undefined = undefined,
    private readonly fetchFn: FetchLike = fetch,
  ) {
    this.remote = !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|\/|$)/i.test(url);
  }

  async turn(req: TurnRequest): Promise<TurnResult> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.url.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: this.model,
          stream: true,
          stream_options: { include_usage: true },
          temperature: 0.2,
          messages: toOpenAi(req.system, req.messages),
          tools: req.tools.map((t) => ({ type: 'function', function: t })),
        }),
        ...(req.signal ? { signal: req.signal } : {}),
      });
    } catch (e) {
      throw new ProviderError(
        `Servidor de LLM indisponível em ${this.url}: ${(e as Error).message}`,
        'unreachable',
      );
    }
    if (!res.ok)
      throw new ProviderError(
        `Servidor de LLM respondeu ${res.status}: ${(await res.text()).slice(0, 200)}`,
        'http',
      );

    let text = '';
    const partial = new Map<number, { id: string; name: string; args: string }>();
    let usage = { inputTokens: 0, outputTokens: 0 };
    let finish: string | null = null;
    for await (const line of readLines(res)) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') break;
      const d = JSON.parse(data) as Delta;
      if (d.usage)
        usage = {
          inputTokens: d.usage.prompt_tokens ?? 0,
          outputTokens: d.usage.completion_tokens ?? 0,
        };
      const ch = d.choices?.[0];
      if (!ch) continue;
      if (ch.finish_reason) finish = ch.finish_reason;
      const delta = ch.delta?.content;
      if (delta) {
        text += delta;
        req.onText?.(delta);
      }
      for (const tc of ch.delta?.tool_calls ?? []) {
        const p = partial.get(tc.index) ?? { id: tc.id ?? `call_${tc.index}`, name: '', args: '' };
        if (tc.id) p.id = tc.id;
        if (tc.function?.name) p.name += tc.function.name;
        if (tc.function?.arguments) p.args += tc.function.arguments;
        partial.set(tc.index, p);
      }
    }
    const toolCalls: ToolCall[] = [...partial.values()].map((p) => ({
      id: p.id,
      name: p.name,
      args: p.args.trim() ? (JSON.parse(p.args) as Record<string, unknown>) : {},
    }));
    const stop: TurnResult['stop'] = toolCalls.length
      ? 'tool_use'
      : finish === 'length'
        ? 'max_tokens'
        : finish === 'content_filter'
          ? 'refusal'
          : 'end';
    return { text, toolCalls, stop, usage };
  }
}
