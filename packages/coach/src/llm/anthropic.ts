import Anthropic from '@anthropic-ai/sdk';
import {
  ProviderError,
  type ChatMessage,
  type FetchLike,
  type LlmProvider,
  type ToolCall,
  type TurnRequest,
  type TurnResult,
} from './types';

/** Preço por milhão de tokens (entrada, saída) em US$, para o contador de custo. */
export const ANTHROPIC_PRICES: Record<string, [number, number]> = {
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5': [4, 20],
};

export function anthropicCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number,
): number | null {
  const p = ANTHROPIC_PRICES[model];
  return p ? (inputTokens * p[0] + outputTokens * p[1]) / 1_000_000 : null;
}

function toAnthropic(messages: readonly ChatMessage[]): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  let pendingResults: Anthropic.ToolResultBlockParam[] = [];
  const flush = () => {
    if (pendingResults.length) out.push({ role: 'user', content: pendingResults });
    pendingResults = [];
  };
  for (const m of messages) {
    if (m.role === 'tool') {
      pendingResults.push({ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content });
      continue;
    }
    flush();
    if (m.role === 'user') out.push({ role: 'user', content: m.content });
    else if (m.raw)
      out.push({ role: 'assistant', content: m.raw as Anthropic.ContentBlockParam[] });
    else {
      const blocks: Anthropic.ContentBlockParam[] = [];
      if (m.content) blocks.push({ type: 'text', text: m.content });
      for (const c of m.toolCalls ?? [])
        blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.args });
      out.push({ role: 'assistant', content: blocks });
    }
  }
  flush();
  return out;
}

/**
 * Anthropic (opcional, na nuvem): os dados do trade saem do PC. Usa o SDK oficial com
 * streaming; os blocos do assistente (inclusive thinking) voltam sem mudança no próximo turno.
 */
export class AnthropicProvider implements LlmProvider {
  readonly name = 'anthropic' as const;
  readonly remote = true;
  private readonly client: Anthropic;

  constructor(
    readonly model: string,
    opts: { apiKey?: string; fetch?: FetchLike; maxRetries?: number } = {},
  ) {
    this.client = new Anthropic({
      ...(opts.apiKey ? { apiKey: opts.apiKey } : {}),
      ...(opts.fetch ? { fetch: opts.fetch as unknown as typeof fetch } : {}),
      ...(opts.maxRetries !== undefined ? { maxRetries: opts.maxRetries } : {}),
    });
  }

  async turn(req: TurnRequest): Promise<TurnResult> {
    let msg: Anthropic.Message;
    try {
      const stream = this.client.messages.stream(
        {
          model: this.model,
          max_tokens: 16000,
          system: req.system,
          // chat curto e números já calculados pelo motor: esforço baixo basta
          output_config: { effort: 'low' },
          messages: toAnthropic(req.messages),
          tools: req.tools.map((t) => ({
            name: t.name,
            description: t.description,
            input_schema: t.parameters,
            eager_input_streaming: true,
          })),
        },
        req.signal ? { signal: req.signal } : undefined,
      );
      stream.on('text', (d) => req.onText?.(d));
      msg = await stream.finalMessage();
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError)
        throw new ProviderError('Chave da Anthropic inválida (ANTHROPIC_API_KEY).', 'config');
      if (e instanceof Anthropic.APIConnectionError)
        throw new ProviderError(`Sem conexão com a Anthropic: ${e.message}`, 'unreachable');
      if (e instanceof Anthropic.APIError)
        throw new ProviderError(`Anthropic respondeu ${e.status}: ${e.message}`, 'http');
      throw new ProviderError(
        `Falha ao ler a resposta da Anthropic: ${(e as Error).message}`,
        'http',
      );
    }

    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    const toolCalls: ToolCall[] = msg.content.flatMap((b) =>
      b.type === 'tool_use'
        ? [{ id: b.id, name: b.name, args: (b.input ?? {}) as Record<string, unknown> }]
        : [],
    );
    const stop: TurnResult['stop'] =
      msg.stop_reason === 'refusal'
        ? 'refusal'
        : msg.stop_reason === 'max_tokens'
          ? 'max_tokens'
          : toolCalls.length
            ? 'tool_use'
            : msg.stop_reason === 'end_turn'
              ? 'end'
              : 'other';
    return {
      text,
      // uma entrada truncada ou recusada nunca roda ferramenta
      toolCalls: stop === 'tool_use' ? toolCalls : [],
      stop,
      usage: { inputTokens: msg.usage.input_tokens, outputTokens: msg.usage.output_tokens },
      raw: msg.content,
    };
  }
}
