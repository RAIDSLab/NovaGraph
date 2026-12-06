import type {
  AiChatMessage,
  AiEffort,
  AiPlanLimits,
  AiErrorCode,
  AiReasoning,
  AiToolCall,
  AiToolChoice,
  AiToolDefinition,
  AiUsage,
} from "../../../shared/ai-protocol";

/**
 * How hard the model thinks, chosen in the frame's settings. Each provider
 * offers the levels it supports (`EFFORT_LEVELS` in key-store.ts); a server
 * that rejects the level gets the request without it.
 */
export type Effort = AiEffort;

export const EFFORTS: readonly Effort[] = [
  "none",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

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
  /**
   * See AiRequest's chat `toolChoice`. The OpenAI-compatible adapter sends
   * it (retrying with "auto" if the server rejects it); the Anthropic
   * adapter keeps "auto", since a forced tool call cannot be combined with
   * the extended thinking it asks for.
   */
  toolChoice?: AiToolChoice;
  /** See AiRequest's chat `reasoning`; it overrides `effort`. */
  reasoning?: AiReasoning;
  /** The user's effort setting; undefined: the adapter's default. */
  effort?: Effort;
};

export type ChatOutput = {
  toolCall: AiToolCall | null;
  text: string;
  reasoning: string | null;
  model: string;
  usage: AiUsage | null;
  stopReason: string | null;
  toolCallCount: number;
  /** The model's context window, when the provider reports it. */
  contextTokens?: number | null;
  /** Subscription plan usage, when a local CLI reports it. */
  limits?: AiPlanLimits | null;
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

/**
 * A failed provider call. `message` is fixed wording chosen here and is the
 * only part sent to the app. `detail` is what the server said, which can
 * quote the request or name the endpoint: it is shown in this frame's
 * settings page ("Test connection") and never leaves the frame.
 */
export class ProviderError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly detail: string | null = null
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/** For the settings page: the fixed message plus what the server said. */
export const describeProviderError = (error: ProviderError) =>
  error.detail ? `${error.message} ${error.detail}` : error.message;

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
