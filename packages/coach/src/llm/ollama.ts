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

interface OllamaChunk {
  message?: {
    content?: string;
    tool_calls?: Array<{ function: { name: string; arguments: Record<string, unknown> | string } }>;
  };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

function toOllama(system: string, messages: readonly ChatMessage[]) {
  const out: Array<Record<string, unknown>> = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'assistant')
      out.push({
        role: 'assistant',
        content: m.content,
        ...(m.toolCalls?.length
          ? {
              tool_calls: m.toolCalls.map((c) => ({
                function: { name: c.name, arguments: c.args },
              })),
            }
          : {}),
      });
    else if (m.role === 'tool') out.push({ role: 'tool', content: m.content, tool_name: m.name });
    else out.push({ role: 'user', content: m.content });
  }
  return out;
}

/** Ollama local (`/api/chat`), com tool calling e streaming NDJSON. */
export class OllamaProvider implements LlmProvider {
  readonly name = 'ollama' as const;
  readonly remote = false;

  constructor(
    readonly model: string,
    private readonly url = 'http://127.0.0.1:11434',
    private readonly fetchFn: FetchLike = fetch,
  ) {}

  async turn(req: TurnRequest): Promise<TurnResult> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.url.replace(/\/$/, '')}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          stream: true,
          messages: toOllama(req.system, req.messages),
          tools: req.tools.map((t) => ({ type: 'function', function: t })),
          options: { temperature: 0.2 },
        }),
        ...(req.signal ? { signal: req.signal } : {}),
      });
    } catch (e) {
      throw new ProviderError(
        `Ollama indisponível em ${this.url}: ${(e as Error).message}`,
        'unreachable',
      );
    }
    if (!res.ok)
      throw new ProviderError(
        `Ollama respondeu ${res.status}: ${(await res.text()).slice(0, 200)}`,
        'http',
      );

    let text = '';
    const toolCalls: ToolCall[] = [];
    let usage = { inputTokens: 0, outputTokens: 0 };
    let stop: TurnResult['stop'] = 'end';
    for await (const line of readLines(res)) {
      const c = JSON.parse(line) as OllamaChunk;
      if (c.error) throw new ProviderError(`Ollama: ${c.error}`, 'http');
      const delta = c.message?.content ?? '';
      if (delta) {
        text += delta;
        req.onText?.(delta);
      }
      for (const tc of c.message?.tool_calls ?? []) {
        const args =
          typeof tc.function.arguments === 'string'
            ? (JSON.parse(tc.function.arguments) as Record<string, unknown>)
            : tc.function.arguments;
        toolCalls.push({ id: `call_${toolCalls.length + 1}`, name: tc.function.name, args });
      }
      if (c.done) {
        usage = { inputTokens: c.prompt_eval_count ?? 0, outputTokens: c.eval_count ?? 0 };
        if (c.done_reason === 'length') stop = 'max_tokens';
      }
    }
    if (toolCalls.length) stop = 'tool_use';
    return { text, toolCalls, stop, usage };
  }
}

/** Lista os modelos instalados no Ollama (para a tela de status). */
export async function ollamaModels(url: string, fetchFn: FetchLike = fetch): Promise<string[]> {
  const res = await fetchFn(`${url.replace(/\/$/, '')}/api/tags`, {
    signal: AbortSignal.timeout(1500),
  });
  if (!res.ok) throw new ProviderError(`Ollama respondeu ${res.status}`, 'http');
  const body = (await res.json()) as { models?: Array<{ name: string }> };
  return (body.models ?? []).map((m) => m.name);
}
