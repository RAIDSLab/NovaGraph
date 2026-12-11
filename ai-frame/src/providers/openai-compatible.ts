import type {
  AiReasoning,
  AiToolChoice,
  AiToolDefinition,
} from "../../../shared/ai-protocol";

import {
  chatCompletionUsage,
  clipReasoning,
  errorCodeForStatus,
  parseJsonToolCall,
  ProviderError,
  type ChatInput,
  type ChatOutput,
  type Effort,
  type Endpoint,
  type Provider,
} from "./types";

/**
 * Chat Completions over plain `fetch`, for OpenAI, Ollama and other servers
 * that speak the same protocol. No SDK: local servers often allow only a
 * short list of CORS request headers, and this frame holds the API key, so it
 * should carry as little third-party code as possible.
 */

const joinUrl = (baseUrl: string, path: string) =>
  `${baseUrl.replace(/\/+$/, "")}${path}`;

function headers(endpoint: Endpoint): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(endpoint.apiKey ? { Authorization: `Bearer ${endpoint.apiKey}` } : {}),
  };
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
      headers: headers(endpoint),
      body: init.method === "POST" ? JSON.stringify(init.body) : undefined,
      signal: endpoint.signal,
      // Never follow a redirect: it could carry the key to another origin.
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
      "Could not reach the endpoint. Check the URL, that the server is running, and that it allows requests from this page (CORS)."
    );
  }

  const raw = await response.text();
  let body: unknown = null;
  try {
    body = raw ? JSON.parse(raw) : null;
  } catch {
    // Non-JSON bodies are reported through the status code below.
  }

  if (!response.ok) {
    const url = joinUrl(endpoint.baseUrl, path);
    const hint =
      response.status === 404 && !/\/v1(\/|$)/.test(new URL(url).pathname)
        ? " OpenAI-compatible servers usually serve their API under /v1, for example http://localhost:1234/v1."
        : "";
    throw new ProviderError(
      errorCodeForStatus(response.status),
      `The endpoint answered ${response.status}.${hint}`,
      readErrorMessage(body)
    );
  }
  return body;
}

function readErrorMessage(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const error = (body as { error?: unknown }).error;
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return null;
}

export function normalizeChatCompletion(
  body: unknown,
  toolNames: readonly string[],
  fallbackModel: string
): ChatOutput {
  const record = (body ?? {}) as {
    model?: unknown;
    usage?: unknown;
    choices?: {
      finish_reason?: unknown;
      message?: {
        content?: unknown;
        reasoning?: unknown;
        reasoning_content?: unknown;
        refusal?: unknown;
        tool_calls?: {
          function?: { name?: unknown; arguments?: unknown };
        }[];
      };
    }[];
  };
  const message = record.choices?.[0]?.message;
  if (!message) {
    throw new ProviderError("provider", "The endpoint returned no message");
  }
  if (typeof message.refusal === "string" && message.refusal) {
    throw new ProviderError("refused", "The model declined this request");
  }

  const model = typeof record.model === "string" ? record.model : fallbackModel;
  const finish = record.choices?.[0]?.finish_reason;
  // Thinking models report reasoning in one of three ways: `reasoning`
  // (Ollama), `reasoning_content` (vLLM, DeepSeek), or <think> tags inside
  // the content. Take it out of the content either way.
  const raw = typeof message.content === "string" ? message.content : "";
  const tagged: string[] = [];
  const text = raw
    .replace(/<think>([\s\S]*?)(<\/think>|$)/gi, (_, inner: string) => {
      tagged.push(inner);
      return "";
    })
    .trim();
  const reasoning = clipReasoning(
    [message.reasoning, message.reasoning_content, ...tagged]
      .filter((part): part is string => typeof part === "string")
      .join("\n")
  );
  const meta = {
    reasoning,
    model,
    usage: chatCompletionUsage(record.usage),
    stopReason: typeof finish === "string" ? finish : null,
  };

  const toolCallCount = message.tool_calls?.length ?? 0;
  const call = message.tool_calls?.[0]?.function;
  if (call && typeof call.name === "string") {
    let input: unknown = call.arguments ?? {};
    if (typeof input === "string") {
      try {
        input = input.trim() ? JSON.parse(input) : {};
      } catch {
        throw new ProviderError(
          "provider",
          "The model returned tool arguments that are not valid JSON"
        );
      }
    }
    return {
      ...meta,
      toolCall: { name: call.name, input },
      text,
      toolCallCount,
    };
  }

  // Small local models often write the call into the reply text instead.
  const written = parseJsonToolCall(text, toolNames);
  if (written) {
    return { ...meta, toolCall: written, text: "", toolCallCount: 1 };
  }
  return { ...meta, toolCall: null, text, toolCallCount: 0 };
}

/** Instructions for models that cannot use the tool-call channel at all. */
export function jsonModeInstructions(tools: AiToolDefinition[]): string {
  const catalog = tools.map((tool) => ({
    tool: tool.name,
    description: tool.description,
    input: tool.inputSchema,
  }));
  return [
    "You cannot call tools directly. To use one, reply with a single JSON object and nothing else:",
    '{"tool": "<tool name>", "input": { ... }}',
    "To ask the user a question instead, reply in plain text.",
    "Available tools:",
    JSON.stringify(catalog),
  ].join("\n");
}

/**
 * The server said it cannot take tools (an Ollama model without tool
 * support, vLLM without a tool parser). Other 400s that merely mention a
 * tool are real errors and are reported, not retried without tools.
 */
const TOOLS_UNSUPPORTED =
  /does not support tools|tools? (?:are|is) not supported|not support(?:ed)? (?:for )?tool|tool[_ ]choice.{0,40}requires|tool[_ ]calls? (?:are|is) not supported|unsupported .{0,20}tools?/i;

export const toolsUnsupported = (error: unknown) =>
  error instanceof ProviderError &&
  error.code === "bad-request" &&
  TOOLS_UNSUPPORTED.test(error.detail ?? "");

/**
 * How the effort setting is sent: OpenAI's `reasoning_effort`, or the
 * `thinking: { type: "enabled" | "disabled" }` switch some servers take
 * instead (Z.AI), where any level but "none" turns thinking on.
 */
export type EffortParam = "reasoning_effort" | "thinking";

function effortField(
  param: EffortParam,
  effort: AiReasoning | Effort | undefined
): Record<string, unknown> {
  if (!effort) return {};
  if (param === "thinking") {
    return { thinking: { type: effort === "none" ? "disabled" : "enabled" } };
  }
  return { reasoning_effort: effort };
}

export function createOpenAiCompatibleProvider({
  effortParam,
}: {
  effortParam: EffortParam;
}): Provider {
  return {
    async chat(input: ChatInput): Promise<ChatOutput> {
      const toolNames = input.tools.map((tool) => tool.name);
      const messages = (system: string[]) => [
        { role: "system", content: system.join("\n\n") },
        ...input.messages,
      ];

      // `reasoning_effort`: the request's own "none" (thinking off), else the
      // user's setting. A server that rejects it gets the request without it.
      let effort: AiReasoning | Effort | undefined =
        input.reasoning ?? input.effort;
      const send = async (choice: AiToolChoice) => {
        try {
          return await withTools(choice);
        } catch (error) {
          if (
            effort &&
            error instanceof ProviderError &&
            error.code === "bad-request" &&
            /reasoning|thinking/i.test(`${error.message} ${error.detail ?? ""}`)
          ) {
            effort = undefined;
            return await withTools(choice);
          }
          throw error;
        }
      };

      const withTools = async (choice: AiToolChoice) =>
        normalizeChatCompletion(
          await request(input, "/chat/completions", {
            method: "POST",
            body: {
              model: input.model,
              messages: messages(input.system),
              tools: input.tools.map((tool) => ({
                type: "function",
                function: {
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.inputSchema,
                },
              })),
              tool_choice: choice,
              ...effortField(effortParam, effort),
              stream: false,
            },
          }),
          toolNames,
          input.model
        );

      try {
        try {
          return await send(input.toolChoice ?? "auto");
        } catch (error) {
          if (
            input.toolChoice !== "required" ||
            !(error instanceof ProviderError) ||
            error.code !== "bad-request" ||
            toolsUnsupported(error)
          ) {
            throw error;
          }
          // A server that cannot force a tool call: ask without forcing.
          return await send("auto");
        }
      } catch (error) {
        if (!toolsUnsupported(error)) throw error;
      }

      const body = await request(input, "/chat/completions", {
        method: "POST",
        body: {
          model: input.model,
          messages: messages([
            ...input.system,
            jsonModeInstructions(input.tools),
          ]),
          stream: false,
        },
      });
      return normalizeChatCompletion(body, toolNames, input.model);
    },

    async listModels(endpoint: Endpoint): Promise<string[]> {
      const body = (await request(endpoint, "/models", { method: "GET" })) as {
        data?: { id?: unknown }[];
      } | null;
      return (
        (body?.data ?? [])
          .map((model) => model.id)
          .filter((id): id is string => typeof id === "string")
          // Gemini lists `models/gemini-…`; chat takes the bare name.
          .map((id) => id.replace(/^models\//, ""))
          .sort()
      );
    },
  };
}

export const openAiCompatibleProvider = createOpenAiCompatibleProvider({
  effortParam: "reasoning_effort",
});
