import type {
  AiChatMessage,
  AiPlanLimits,
  AiUsage,
} from "../../../shared/ai-protocol";

import { jsonModeInstructions } from "./openai-compatible";
import {
  clipReasoning,
  parseJsonToolCall,
  ProviderError,
  type ChatInput,
  type ChatOutput,
  type Endpoint,
  type Provider,
} from "./types";

/**
 * A command-line agent on this computer (Claude Code, Codex, Antigravity),
 * reached through the local bridge (`server/ai-cli-bridge.mjs`). The bridge
 * runs the CLI once per request with one system text and one prompt, and
 * returns the final answer text. The CLIs have no channel for our tools, so
 * the tools are described in the system text and the call is read back from
 * the answer, as for models without tool calling.
 *
 * The bridge token is the endpoint's "key": stored and sent like one.
 */

const joinUrl = (baseUrl: string, path: string) =>
  `${baseUrl.replace(/\/+$/, "")}${path}`;

/** The CLI is an agent with its own tools; here it should only answer. */
const CLI_PREAMBLE =
  "You are answering through a text-only bridge. Do not use any of your own tools, files, shell commands or web access; everything you need is in this prompt. Answer directly.";

const REQUIRED_TOOL =
  "This answer must be exactly one JSON tool call as described above, with no other text.";

type BridgeError = { error?: { code?: unknown; message?: unknown } };

/** Earlier turns as tagged blocks, then the question to answer. */
export function cliPrompt(messages: AiChatMessage[]): string {
  if (messages.length === 1) return messages[0].content;
  const turns = messages.map(
    (message) => `<${message.role}>\n${message.content}\n</${message.role}>`
  );
  return [
    "The conversation so far, oldest first. Reply to the last user message only.",
    ...turns,
  ].join("\n\n");
}

export function cliSystem(
  input: Pick<ChatInput, "system" | "tools" | "toolChoice">
) {
  return [
    CLI_PREAMBLE,
    ...input.system,
    ...(input.tools.length ? [jsonModeInstructions(input.tools)] : []),
    ...(input.tools.length && input.toolChoice === "required"
      ? [REQUIRED_TOOL]
      : []),
  ].join("\n\n");
}

async function request(
  endpoint: Endpoint,
  path: string,
  init: { method: "GET" } | { method: "POST"; body: unknown }
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(joinUrl(endpoint.baseUrl, path), {
      method: init.method,
      headers: {
        "Content-Type": "application/json",
        ...(endpoint.apiKey
          ? { Authorization: `Bearer ${endpoint.apiKey}` }
          : {}),
      },
      body: init.method === "POST" ? JSON.stringify(init.body) : undefined,
      signal: endpoint.signal,
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ProviderError("cancelled", "Request cancelled");
    }
    throw new ProviderError(
      "network",
      "Could not reach the local CLI bridge. Start it with: npm run ai-cli-bridge"
    );
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // Reported through the status below.
  }
  if (response.ok) return body;

  const error = (body as BridgeError | null)?.error;
  const code = typeof error?.code === "string" ? error.code : "";
  const detail = typeof error?.message === "string" ? error.message : null;
  switch (code) {
    case "auth":
      throw new ProviderError(
        "auth",
        "The bridge token is wrong. Copy it again from the bridge's output.",
        detail
      );
    case "cli-auth":
      throw new ProviderError(
        "auth",
        "The CLI is not signed in. Sign in to it in a terminal, then try again.",
        detail
      );
    case "origin":
      throw new ProviderError(
        "auth",
        "The bridge does not accept requests from this page. Start it with AI_FRAME_ORIGIN set to this page's origin.",
        detail
      );
    case "not-installed":
      throw new ProviderError(
        "bad-request",
        "That CLI is not installed on this computer.",
        detail
      );
    case "busy":
      throw new ProviderError("busy", "The bridge is busy. Try again shortly.");
    case "too-large":
      throw new ProviderError("too-large", "The request is too large");
    case "cancelled":
      throw new ProviderError("cancelled", "Request cancelled");
    case "timeout":
      throw new ProviderError(
        "provider",
        "The CLI took too long to answer.",
        detail
      );
    default:
      throw new ProviderError(
        response.status === 400 ? "bad-request" : "provider",
        `The CLI bridge answered ${response.status}.`,
        detail
      );
  }
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;

function readUsage(value: unknown): AiUsage | null {
  if (typeof value !== "object" || value === null) return null;
  const u = value as Record<string, unknown>;
  return {
    inputTokens: count(u.inputTokens),
    outputTokens: count(u.outputTokens),
    cacheReadTokens: count(u.cacheReadTokens),
    cacheWriteTokens: count(u.cacheWriteTokens),
  };
}

/** The bridge's plan usage, checked field by field. */
export function readLimits(value: unknown): AiPlanLimits | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as { windows?: unknown; plan?: unknown };
  const windows = (Array.isArray(record.windows) ? record.windows : [])
    .map((w) => (w ?? {}) as Record<string, unknown>)
    .filter(
      (w) =>
        typeof w.label === "string" &&
        typeof w.usedPercent === "number" &&
        Number.isFinite(w.usedPercent)
    )
    .slice(0, 4)
    .map((w) => ({
      label: String(w.label).slice(0, 40),
      usedPercent: Math.min(100, Math.max(0, Number(w.usedPercent))),
      resetsAt: typeof w.resetsAt === "number" ? w.resetsAt : null,
    }));
  if (windows.length === 0) return null;
  return {
    windows,
    plan: typeof record.plan === "string" ? record.plan.slice(0, 40) : null,
  };
}

/** Plan usage for the CLI that `model` names, as the bridge last saw it. */
export async function fetchCliLimits(
  endpoint: Endpoint,
  model: string
): Promise<AiPlanLimits | null> {
  const cli = splitCliModel(model).cli;
  if (!cli) return null;
  try {
    const body = (await request(endpoint, `/v1/limits?cli=${cli}`, {
      method: "GET",
    })) as { limits?: unknown } | null;
    return readLimits(body?.limits);
  } catch {
    return null;
  }
}

export function normalizeCliAnswer(
  body: unknown,
  toolNames: readonly string[],
  fallbackModel: string
): ChatOutput {
  const record = (body ?? {}) as Record<string, unknown>;
  if (typeof record.text !== "string") {
    throw new ProviderError("provider", "The CLI bridge returned no answer");
  }
  const tagged: string[] = [];
  const text = record.text
    .replace(/<think>([\s\S]*?)(<\/think>|$)/gi, (_, inner: string) => {
      tagged.push(inner);
      return "";
    })
    .trim();
  const meta = {
    reasoning: clipReasoning(tagged.join("\n")),
    model: typeof record.model === "string" ? record.model : fallbackModel,
    usage: readUsage(record.usage),
    stopReason:
      typeof record.stopReason === "string" ? record.stopReason : null,
    contextTokens: count(record.contextTokens),
    limits: readLimits(record.limits),
  };
  const call = parseJsonToolCall(text, toolNames);
  if (call) return { ...meta, toolCall: call, text: "", toolCallCount: 1 };
  return { ...meta, toolCall: null, text, toolCallCount: 0 };
}

/** The CLIs the bridge can run, in the order the settings page shows them. */
export const CLI_KINDS = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "agy", label: "Antigravity" },
  { id: "cursor", label: "Cursor" },
] as const;

export type CliKind = (typeof CLI_KINDS)[number]["id"];

/** The program each CLI runs as (`binOf` in public/ai-cli-bridge.mjs). */
export const CLI_BIN: Record<CliKind, string> = {
  claude: "claude",
  codex: "codex",
  agy: "agy",
  cursor: "cursor-agent",
};

const isCliKind = (value: string): value is CliKind =>
  CLI_KINDS.some((kind) => kind.id === value);

/**
 * The stored model is `cli` (the CLI's default model) or `cli:model`.
 * Returns null for the CLI when the value names none.
 */
export function splitCliModel(value: string): {
  cli: CliKind | null;
  model: string;
} {
  const [head, ...rest] = value.trim().split(":");
  return isCliKind(head)
    ? { cli: head, model: rest.join(":") }
    : { cli: null, model: "" };
}

export function joinCliModel(cli: CliKind, model: string): string {
  let name = model.trim();
  // Accept the full form typed into the model field too.
  if (name.startsWith(`${cli}:`)) name = name.slice(cli.length + 1);
  return name && name !== cli ? `${cli}:${name}` : cli;
}

/**
 * What the bridge found on this computer: which CLIs are installed and the
 * models each lists (without the `cli:` prefix; the CLI's default is not
 * listed).
 */
export async function scanCliBridge(endpoint: Endpoint): Promise<{
  installed: Partial<Record<CliKind, boolean>>;
  /** True / false from the CLI's own status; null when it could not tell. */
  signedIn: Partial<Record<CliKind, boolean | null>>;
  /** The command that signs in, to show the user. */
  login: Partial<Record<CliKind, string>>;
  models: Partial<Record<CliKind, string[]>>;
}> {
  const body = (await request(endpoint, "/v1/models", {
    method: "GET",
  })) as { clis?: unknown; models?: unknown } | null;
  const installed: Partial<Record<CliKind, boolean>> = {};
  const signedIn: Partial<Record<CliKind, boolean | null>> = {};
  const login: Partial<Record<CliKind, string>> = {};
  for (const entry of Array.isArray(body?.clis) ? body.clis : []) {
    const record = (entry ?? {}) as Record<string, unknown>;
    const id = record.id;
    if (typeof id !== "string" || !isCliKind(id)) continue;
    installed[id] = record.installed === true;
    signedIn[id] =
      typeof record.signedIn === "boolean" ? record.signedIn : null;
    if (typeof record.login === "string") login[id] = record.login;
  }
  const models: Partial<Record<CliKind, string[]>> = {};
  for (const id of Array.isArray(body?.models) ? body.models : []) {
    if (typeof id !== "string") continue;
    const { cli, model } = splitCliModel(id);
    if (cli && model) (models[cli] ??= []).push(model);
  }
  return { installed, signedIn, login, models };
}

/**
 * Ports the bridge tries when started without --port, in order
 * (`DEFAULT_PORTS` in public/ai-cli-bridge.mjs). On Windows some of them
 * can be reserved by the system, so the bridge may be on a later one.
 */
export const BRIDGE_PORTS = [3010, 11435, 23010, 33010, 43010];

/** Whether a NovaGraph bridge answers at `baseUrl`. */
async function bridgeAt(baseUrl: string): Promise<boolean> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 1500);
  try {
    const response = await fetch(joinUrl(baseUrl, "/v1/health"), {
      signal: abort.signal,
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    const body = (await response.json()) as { bridge?: unknown } | null;
    return body?.bridge === "novagraph-ai-cli";
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Where the bridge is: `baseUrl` if it answers there, otherwise the first
 * default port on this computer where one answers, or null.
 */
export async function locateBridge(baseUrl: string): Promise<string | null> {
  if (await bridgeAt(baseUrl)) return baseUrl;
  for (const port of BRIDGE_PORTS) {
    const candidate = `http://127.0.0.1:${port}`;
    if (candidate === baseUrl.replace(/\/+$/, "")) continue;
    if (await bridgeAt(candidate)) return candidate;
  }
  return null;
}

export const localCliProvider: Provider = {
  async chat(input: ChatInput): Promise<ChatOutput> {
    const body = await request(input, "/v1/run", {
      method: "POST",
      body: {
        model: input.model,
        system: cliSystem(input),
        prompt: cliPrompt(input.messages),
        // The CLIs cannot switch thinking off; "none" asks for the least.
        ...(input.reasoning === "none"
          ? { effort: "low" }
          : input.effort && input.effort !== "none"
            ? { effort: input.effort }
            : {}),
      },
    });
    return normalizeCliAnswer(
      body,
      input.tools.map((tool) => tool.name),
      input.model
    );
  },

  async listModels(endpoint: Endpoint): Promise<string[]> {
    const body = (await request(endpoint, "/v1/models", {
      method: "GET",
    })) as { models?: unknown } | null;
    return Array.isArray(body?.models)
      ? body.models.filter((id): id is string => typeof id === "string")
      : [];
  },
};
