import {
  AI_FRAME_CONNECT,
  AI_PROTOCOL_VERSION,
  type AiRequest,
  type AiResponse,
} from "../../shared/ai-protocol";

import type { KeyStore } from "./key-store";
import type { RequestGate } from "./limits";
import { ProviderError, type Provider } from "./providers/types";

type ChatRequest = Extract<AiRequest, { type: "chat" }>;

export type FrameHostDeps = {
  store: KeyStore;
  gate: RequestGate;
  providerFor: (
    kind: NonNullable<ReturnType<KeyStore["status"]>["provider"]>
  ) => Provider;
  post: (message: AiResponse) => void;
  /** Clock for call latency; injectable for tests. */
  now?: () => number;
  onTheme?: (theme: "light" | "dark") => void;
};

/**
 * The only connect message the frame accepts: from the app's origin, carrying
 * a port. Anything else, including any other site that manages to frame this
 * page, is ignored.
 */
export function portFromConnect(
  event: Pick<MessageEvent, "origin" | "data" | "ports">,
  appOrigin: string
): MessagePort | null {
  if (event.origin !== appOrigin) return null;
  const data = event.data as { type?: unknown } | null;
  if (!data || data.type !== AI_FRAME_CONNECT) return null;
  if ((data as { version?: unknown }).version !== AI_PROTOCOL_VERSION) {
    return null;
  }
  return event.ports[0] ?? null;
}

const isString = (value: unknown): value is string => typeof value === "string";

/** Shape check for the one request type that carries real payload. */
export function isValidChat(request: ChatRequest): boolean {
  return (
    isString(request.id) &&
    Array.isArray(request.system) &&
    request.system.every(isString) &&
    Array.isArray(request.tools) &&
    request.tools.every(
      (tool) =>
        tool &&
        isString(tool.name) &&
        isString(tool.description) &&
        typeof tool.inputSchema === "object"
    ) &&
    Array.isArray(request.messages) &&
    request.messages.length > 0 &&
    request.messages.every(
      (message) =>
        message &&
        (message.role === "user" || message.role === "assistant") &&
        isString(message.content)
    )
  );
}

export function createFrameHost(options: FrameHostDeps) {
  const deps = { ...options, now: options.now ?? (() => performance.now()) };
  const running = new Map<string, AbortController>();

  const postStatus = (saved = false) =>
    deps.post({
      type: "status",
      status: deps.store.status(),
      ...(saved ? { saved: true } : {}),
    });

  async function chat(request: ChatRequest) {
    const fail = (
      code: Extract<AiResponse, { type: "error" }>["code"],
      message: string,
      latencyMs?: number
    ) =>
      deps.post({
        type: "error",
        id: String(request.id),
        code,
        message,
        ...(latencyMs === undefined ? {} : { latencyMs }),
      });

    if (!isValidChat(request)) {
      return fail("bad-request", "Malformed request");
    }
    const active = deps.store.activeProvider();
    if (!active) {
      return fail("not-configured", "Choose a model in AI settings first");
    }
    const size = new TextEncoder().encode(JSON.stringify(request)).length;
    const rejected = deps.gate.enter(size);
    if (rejected) {
      const messages = {
        "too-large": "The request is too large",
        busy: "Another request is still running",
        "rate-limited": "Too many requests. Wait a minute and try again",
      } as Record<string, string>;
      return fail(rejected, messages[rejected] ?? "Request rejected");
    }

    const abort = new AbortController();
    running.set(request.id, abort);
    const started = deps.now();
    try {
      const output = await deps.providerFor(active.provider).chat({
        baseUrl: active.baseUrl,
        apiKey: active.apiKey,
        model: active.model,
        system: request.system,
        tools: request.tools,
        messages: request.messages,
        signal: abort.signal,
      });
      deps.post({
        type: "result",
        id: request.id,
        toolCall: output.toolCall,
        text: output.text,
        reasoning: output.reasoning,
        meta: {
          model: output.model,
          usage: output.usage,
          stopReason: output.stopReason,
          latencyMs: Math.round(deps.now() - started),
          toolCallCount: output.toolCallCount,
        },
      });
    } catch (error) {
      const latencyMs = Math.round(deps.now() - started);
      if (abort.signal.aborted) {
        fail("cancelled", "Request cancelled", latencyMs);
      } else if (error instanceof ProviderError) {
        fail(error.code, error.message, latencyMs);
      } else {
        // Unknown errors may quote request details; do not forward them.
        fail("provider", "Unexpected error while calling the model", latencyMs);
      }
    } finally {
      running.delete(request.id);
      deps.gate.leave();
    }
  }

  return {
    postStatus,
    async handle(request: AiRequest) {
      switch (request.type) {
        case "status":
          postStatus();
          return;
        case "theme":
          if (request.theme === "light" || request.theme === "dark") {
            deps.onTheme?.(request.theme);
          }
          return;
        case "cancel":
          running.get(request.id)?.abort();
          return;
        case "chat":
          await chat(request);
          return;
      }
    },
  };
}
