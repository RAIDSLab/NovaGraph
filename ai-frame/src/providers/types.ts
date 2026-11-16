import type {
  AiChatMessage,
  AiErrorCode,
  AiToolCall,
  AiToolDefinition,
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
  model: string;
};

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
