import type {
  AiChatMessage,
  AiErrorCode,
  AiToolCall,
  AiToolDefinition,
  AiUsage,
} from "../../../shared/ai-protocol";

export type Endpoint = {
  baseUrl: string;
  apiKey: string | null;
  signal?: AbortSignal;
};

export type ChatInput = Endpoint & {
  model: string;
  system: string[];
  tools: AiToolDefinition[];
  messages: AiChatMessage[];
};

export type ChatOutput = {
  toolCall: AiToolCall | null;
  text: string;
  reasoning: string | null;
  model: string;
  usage: AiUsage | null;
  stopReason: string | null;
  toolCallCount: number;
};

/** Reasoning can be long; the app only shows it on request. */
export const MAX_REASONING_CHARS = 8000;

export function clipReasoning(text: string | null | undefined): string | null {
  const trimmed = text?.trim();
  if (!trimmed) return null;
  return trimmed.length > MAX_REASONING_CHARS
    ? `${trimmed.slice(0, MAX_REASONING_CHARS)}…`
    : trimmed;
}

const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;

/**
 * Anthropic reports uncached input separately from cache reads and writes;
 * the total prompt is their sum.
 */
export function anthropicUsage(usage: unknown): AiUsage | null {
  if (typeof usage !== "object" || usage === null) return null;
  const u = usage as Record<string, unknown>;
  const input = count(u.input_tokens);
  const read = count(u.cache_read_input_tokens);
  const write = count(u.cache_creation_input_tokens);
  return {
    inputTokens: input === null ? null : input + (read ?? 0) + (write ?? 0),
    outputTokens: count(u.output_tokens),
    cacheReadTokens: read,
    cacheWriteTokens: write,
  };
}

/** OpenAI-style `usage`: `prompt_tokens` already includes cached tokens. */
export function chatCompletionUsage(usage: unknown): AiUsage | null {
  if (typeof usage !== "object" || usage === null) return null;
  const u = usage as Record<string, unknown>;
  const details = (u.prompt_tokens_details ?? {}) as Record<string, unknown>;
  return {
    inputTokens: count(u.prompt_tokens),
    outputTokens: count(u.completion_tokens),
    cacheReadTokens: count(details.cached_tokens),
    cacheWriteTokens: null,
  };
}

export interface Provider {
  chat(input: ChatInput): Promise<ChatOutput>;
  listModels(endpoint: Endpoint): Promise<string[]>;
}

export class ProviderError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export function errorCodeForStatus(status: number): AiErrorCode {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate-limited";
  if (status >= 400 && status < 500) return "bad-request";
  return "provider";
}

/**
 * Some models answer with the call written out as JSON instead of using the
 * tool-call channel. Accept `{"tool": name, "input": {...}}` (and the common
 * `name` / `arguments` spelling) when the name is one of ours.
 */
export function parseJsonToolCall(
  text: string,
  toolNames: readonly string[]
): AiToolCall | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const name = record.tool ?? record.name;
  if (typeof name !== "string" || !toolNames.includes(name)) return null;
  let input = record.input ?? record.arguments ?? record.parameters ?? {};
  if (typeof input === "string") {
    try {
      input = JSON.parse(input);
    } catch {
      return null;
    }
  }
  return { name, input };
}
