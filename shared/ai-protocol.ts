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
export const AI_PROTOCOL_VERSION = 5;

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

/**
 * "cli": a command-line agent on this computer (Claude Code, Codex,
 * Antigravity, Cursor) reached through the local bridge
 * (`npm run ai-cli-bridge`).
 */
export type AiProviderKind =
  | "anthropic"
  | "openai"
  | "ollama"
  | "custom"
  | "gemini"
  | "deepseek"
  | "zai"
  | "minimax"
  | "cli";

/** How hard the model thinks; "none" turns thinking off where supported. */
export type AiEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";

/** One usage window of a subscription plan (a CLI's 5-hour or weekly limit). */
export type AiPlanWindow = {
  label: string;
  usedPercent: number;
  /** Epoch milliseconds, or null when not reported. */
  resetsAt: number | null;
};

/** How much of a subscription plan is used, as the CLI reports it. */
export type AiPlanLimits = { windows: AiPlanWindow[]; plan: string | null };

/** A model the user listed in the frame's settings, with its effort levels. */
export type AiModelChoice = { model: string; efforts: AiEffort[] };

export type AiStatus = {
  configured: boolean;
  provider: AiProviderKind | null;
  model: string | null;
  /** The effort setting; null: the provider's default. */
  effort: AiEffort | null;
  /**
   * What the app may switch to with a "select" request: the models listed
   * when the user tested the connection in the frame's settings, plus the
   * current one. Empty when nothing was listed.
   */
  choices: AiModelChoice[];
  /**
   * Plan usage for a local CLI on a subscription, when the CLI reports it
   * (Claude Code with each answer, Codex on request). Absent otherwise.
   */
  limits?: AiPlanLimits | null;
  /**
   * True when the model runs on this machine, so nothing leaves it. False
   * for a local CLI: the bridge is local but the CLI calls a cloud model.
   */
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
  /**
   * The model's context window in tokens, when known: reported by the
   * provider (Claude Code) or configured (Ollama's num_ctx). Absent or null
   * otherwise.
   */
  contextTokens?: number | null;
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
  /**
   * Switch the active provider's model and effort. The frame accepts only a
   * model from the status's `choices` and one of that model's effort levels
   * (null: default); anything else is ignored. The endpoint and key are not
   * affected. Answered with a status.
   */
  | { type: "select"; model: string; effort: AiEffort | null }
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
      /**
       * "required": the answer must be a tool call (requests that offer one
       * tool and accept nothing else). Providers that cannot force it, or a
       * server that rejects it, fall back to "auto". Default "auto".
       */
      toolChoice?: AiToolChoice;
      /**
       * "none": ask the model not to think before answering, for requests
       * whose decisions were already made (writing a generated algorithm's
       * code). Sent to OpenAI-compatible servers as `reasoning_effort`, and
       * dropped when a server rejects it; ignored by the Anthropic adapter.
       * Default: the provider's own setting.
       */
      reasoning?: AiReasoning;
    }
  | { type: "cancel"; id: string };

export type AiToolChoice = "auto" | "required";

export type AiReasoning = "none";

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
    type === "select" ||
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
