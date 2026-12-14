/** Tipos neutros de conversa com ferramentas, convertidos por cada provedor. */

export type ProviderName = 'rules' | 'ollama' | 'openai_compat' | 'anthropic';

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema do objeto de argumentos. */
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  };
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type ChatMessage =
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string;
      toolCalls?: ToolCall[];
      /** Conteúdo bruto do provedor (ex.: blocos de thinking da Anthropic, devolvidos sem mudança). */
      raw?: unknown;
    }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export interface TurnResult {
  text: string;
  toolCalls: ToolCall[];
  stop: 'end' | 'tool_use' | 'max_tokens' | 'refusal' | 'other';
  usage: Usage;
  raw?: unknown;
}

export interface TurnRequest {
  system: string;
  messages: readonly ChatMessage[];
  tools: readonly ToolSpec[];
  signal?: AbortSignal;
  /** Recebe o texto conforme chega (streaming). */
  onText?: (delta: string) => void;
}

export interface LlmProvider {
  readonly name: Exclude<ProviderName, 'rules'>;
  readonly model: string;
  /** Os dados do trade saem do PC (provedor na nuvem). */
  readonly remote: boolean;
  turn(req: TurnRequest): Promise<TurnResult>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Lê um corpo em streaming linha a linha (NDJSON e SSE). */
export async function* readLines(res: Response): AsyncGenerator<string> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line) yield line;
    }
  }
  buf += dec.decode();
  if (buf.trim()) yield buf.trim();
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly kind: 'unreachable' | 'http' | 'config',
  ) {
    super(message);
  }
}
