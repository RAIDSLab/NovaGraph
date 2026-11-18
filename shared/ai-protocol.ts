/**
 * Message protocol between the NovaGraph app and the AI frame.
 *
 * The frame lives on its own origin and is the only place the user's API key
 * exists. Nothing here can read or change the key or the endpoint: those are
 * edited in the frame's own settings UI only. Keep it that way when adding
 * message types.
 */

/**
 * Bump on any change to the messages below. The app and the frame are built
 * and deployed separately, so each refuses to talk to a different version.
 */
export const AI_PROTOCOL_VERSION = 4;

/** Sent with `window.postMessage`; everything afterwards uses the port. */
export const AI_FRAME_READY = "novagraph-ai:ready";
export const AI_FRAME_CONNECT = "novagraph-ai:connect";

export type JsonSchema = {
  type?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  enum?: (string | number)[];
  minimum?: number;
  maximum?: number;
  default?: unknown;
  additionalProperties?: boolean;
};

export type AiToolDefinition = {
  name: string;
  description: string;
  inputSchema: JsonSchema;
};

export type AiChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type AiProviderKind = "anthropic" | "openai" | "ollama" | "custom";

export type AiStatus = {
  configured: boolean;
  provider: AiProviderKind | null;
  model: string | null;
  /** True when the endpoint is on this machine, so nothing leaves it. */
  local: boolean;
};

export type AiToolCall = { name: string; input: unknown };

/**
 * Token counts as reported by the provider, normalised. `inputTokens` is the
 * whole prompt, including any part served from or written to the cache.
 * A field is null when the provider did not report it.
 */
export type AiUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
};

/** What the frame measured about one model call. Contains no content. */
export type AiCallMeta = {
  model: string;
  usage: AiUsage | null;
  /** Provider's own stop reason (`end_turn`, `tool_use`, `stop`, …). */
  stopReason: string | null;
  /** Wall time of the provider call, measured inside the frame. */
  latencyMs: number;
  /** Tool calls the model made; only the first is used. */
  toolCallCount: number;
};

export type AiErrorCode =
  | "not-configured"
  | "busy"
  | "rate-limited"
  | "too-large"
  | "cancelled"
  | "auth"
  | "network"
  | "refused"
  | "bad-request"
  | "provider";

/** App → frame. */
export type AiRequest =
  | { type: "status" }
  | { type: "theme"; theme: "light" | "dark" }
  | {
      type: "chat";
      id: string;
      /**
       * System prompt blocks. The first is the stable rules pack and is the
       * cache boundary; later blocks may change with the workspace.
       */
      system: string[];
      tools: AiToolDefinition[];
      messages: AiChatMessage[];
    }
  | { type: "cancel"; id: string };

/** Frame → app. */
export type AiResponse =
  | {
      type: "status";
      status: AiStatus;
      /**
       * True when the user has just saved settings in the frame, so the app
       * can close the settings dialog.
       */
      saved?: boolean;
    }
  | {
      type: "result";
      id: string;
      toolCall: AiToolCall | null;
      text: string;
      /**
       * The model's reasoning as the provider returns it (a summary for
       * Anthropic models), or null. Shown to the user on request.
       */
      reasoning: string | null;
      meta: AiCallMeta;
    }
  | {
      type: "error";
      id: string;
      code: AiErrorCode;
      message: string;
      /** Present when the provider was reached before the failure. */
      latencyMs?: number;
    };

export function isAiRequest(value: unknown): value is AiRequest {
  if (typeof value !== "object" || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return (
    type === "status" ||
    type === "theme" ||
    type === "chat" ||
    type === "cancel"
  );
}

export function isAiResponse(value: unknown): value is AiResponse {
  if (typeof value !== "object" || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return type === "status" || type === "result" || type === "error";
}

/** `https://host:port` with no path, or null when the value is not a URL. */
export function normalizeOrigin(
  value: string | undefined | null
): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}
