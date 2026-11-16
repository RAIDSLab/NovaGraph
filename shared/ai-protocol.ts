/**
 * Message protocol between the NovaGraph app and the AI frame.
 *
 * The frame lives on its own origin and is the only place the user's API key
 * exists. Nothing here can read or change the key or the endpoint: those are
 * edited in the frame's own settings UI only. Keep it that way when adding
 * message types.
 */

export const AI_PROTOCOL_VERSION = 1;

/** Sent with `window.postMessage`; everything afterwards uses the port. */
export const AI_FRAME_READY = "novagraph-ai:ready";
export const AI_FRAME_CONNECT = "novagraph-ai:connect";

export type JsonSchema = {
  type?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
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
  | { type: "status"; status: AiStatus }
  | {
      type: "result";
      id: string;
      toolCall: AiToolCall | null;
      text: string;
      model: string;
    }
  | { type: "error"; id: string; code: AiErrorCode; message: string };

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
