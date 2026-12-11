import {
  type AiPlanLimits,
  AI_FRAME_CONNECT,
  AI_PROTOCOL_VERSION,
  type AiRequest,
  type AiResponse,
} from "../../shared/ai-protocol";

import type { KeyStore } from "./key-store";
import type { RequestGate } from "./limits";
import { EFFORTS, ProviderError, type Provider } from "./providers/types";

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
  /** The app switched model or effort; the settings page shows it. */
  onSelected?: () => void;
  /** A local CLI's plan usage (see AiStatus.limits); none when absent. */
  limitsFor?: (active: {
    baseUrl: string;
    apiKey: string | null;
    model: string;
  }) => Promise<AiPlanLimits | null>;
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
    (request.toolChoice === undefined ||
      request.toolChoice === "auto" ||
      request.toolChoice === "required") &&
    (request.reasoning === undefined || request.reasoning === "none") &&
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

  /** Plan usage last seen, per CLI (the part of a local CLI model before ":"). */
  const limits = new Map<string, AiPlanLimits>();
  const cliOf = (model: string | null) => (model ?? "").split(":")[0];

  const statusNow = () => {
    const status = deps.store.status();
    const known =
      status.provider === "cli" ? limits.get(cliOf(status.model)) : undefined;
    return known ? { ...status, limits: known } : status;
  };

  const postStatus = (saved = false) => {
    deps.post({
      type: "status",
      status: statusNow(),
      ...(saved ? { saved: true } : {}),
    });
    void refreshLimits();
  };

  /** Ask for a local CLI's plan usage; post the status again if it changed. */
  async function refreshLimits() {
    const active = deps.store.activeProvider();
    if (!active || active.provider !== "cli" || !deps.limitsFor) return;
    const fresh = await deps.limitsFor(active).catch(() => null);
    if (!fresh) return;
    const key = cliOf(active.model);
    const before = JSON.stringify(limits.get(key) ?? null);
    limits.set(key, fresh);
    if (JSON.stringify(fresh) !== before) {
      deps.post({ type: "status", status: statusNow() });
    }
  }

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
    if (deps.store.expireIfIdle()) postStatus();
    const active = deps.store.activeProvider();
    if (!active) {
      return fail("not-configured", "Choose a model in AI settings first");
    }
    deps.store.markUsed();
    const size = new TextEncoder().encode(JSON.stringify(request)).length;
    const rejected = deps.gate.enter(request.id, size);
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
        toolChoice: request.toolChoice,
        reasoning: request.reasoning,
        effort: active.effort,
        signal: abort.signal,
      });
      if (active.provider === "cli" && output.limits) {
        limits.set(cliOf(output.model ?? active.model), output.limits);
        limits.set(cliOf(active.model), output.limits);
        deps.post({ type: "status", status: statusNow() });
      }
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
          contextTokens:
            output.contextTokens ??
            deps.store.contextFor(active.provider, active.model),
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
      deps.gate.leave(request.id);
    }
  }

  return {
    postStatus,
    async handle(request: AiRequest) {
      switch (request.type) {
        case "status":
          postStatus();
          return;
        case "select": {
          const effort =
            request.effort === null || EFFORTS.includes(request.effort)
              ? request.effort
              : undefined;
          if (typeof request.model === "string" && effort !== undefined) {
            if (deps.store.select(request.model, effort)) deps.onSelected?.();
          }
          // The current status either way: the app shows what applies.
          postStatus();
          return;
        }
        case "theme":
          if (request.theme === "light" || request.theme === "dark") {
            deps.onTheme?.(request.theme);
          }
          return;
        case "cancel":
          running.get(request.id)?.abort();
          deps.gate.leave(request.id);
          return;
        case "chat":
          await chat(request);
          return;
      }
    },
  };
}
