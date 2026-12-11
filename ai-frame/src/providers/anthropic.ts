import type Anthropic from "@anthropic-ai/sdk";

import {
  anthropicUsage,
  clipReasoning,
  ProviderError,
  type ChatInput,
  type ChatOutput,
  type Endpoint,
  type Provider,
} from "./types";

/**
 * Room for adaptive thinking plus the longest answer (a generated algorithm
 * of up to 20,000 characters). Still a non-streaming request well inside the
 * SDK's timeout.
 */
const MAX_TOKENS = 16000;

type Sdk = typeof import("@anthropic-ai/sdk");

// Loaded on first use so the SDK is only downloaded by people who pick Anthropic.
let sdkPromise: Promise<Sdk> | null = null;
const loadSdk = () => (sdkPromise ??= import("@anthropic-ai/sdk"));

async function createClient(endpoint: Endpoint) {
  const sdk = await loadSdk();
  const client = new sdk.default({
    apiKey: endpoint.apiKey ?? "",
    baseURL: endpoint.baseUrl,
    // The key is the user's own and never leaves this frame's origin.
    dangerouslyAllowBrowser: true,
    maxRetries: 1,
  });
  return { sdk, client };
}

function toProviderError(sdk: Sdk, error: unknown): ProviderError {
  const A = sdk.default;
  if (error instanceof ProviderError) return error;
  if (error instanceof A.APIUserAbortError) {
    return new ProviderError("cancelled", "Request cancelled");
  }
  if (
    error instanceof A.AuthenticationError ||
    error instanceof A.PermissionDeniedError
  ) {
    return new ProviderError("auth", "The API key was rejected");
  }
  if (error instanceof A.RateLimitError) {
    return new ProviderError("rate-limited", "Rate limited by Anthropic");
  }
  if (error instanceof A.APIConnectionError) {
    return new ProviderError("network", "Could not reach Anthropic");
  }
  if (error instanceof A.APIError) {
    const code = (error.status ?? 500) < 500 ? "bad-request" : "provider";
    return new ProviderError(
      code,
      `Anthropic answered ${error.status ?? "with an error"}.`,
      error.message
    );
  }
  return new ProviderError("provider", "Unexpected error calling Anthropic");
}

export function normalizeAnthropicMessage(message: {
  content: Anthropic.ContentBlock[];
  stop_reason: Anthropic.StopReason | null;
  model: string;
  usage?: unknown;
}): ChatOutput {
  if (message.stop_reason === "refusal") {
    throw new ProviderError("refused", "The model declined this request");
  }
  let text = "";
  let reasoning = "";
  let toolCall: ChatOutput["toolCall"] = null;
  let toolCallCount = 0;
  for (const block of message.content) {
    if (block.type === "text") text += block.text;
    else if (block.type === "thinking") reasoning += `${block.thinking}\n`;
    else if (block.type === "tool_use") {
      toolCallCount++;
      toolCall ??= { name: block.name, input: block.input };
    }
  }
  if (!toolCall && !text && message.stop_reason === "max_tokens") {
    throw new ProviderError("provider", "The model ran out of output tokens");
  }
  return {
    toolCall,
    text: text.trim(),
    reasoning: clipReasoning(reasoning),
    model: message.model,
    usage: anthropicUsage(message.usage),
    stopReason: message.stop_reason,
    toolCallCount,
  };
}

export const anthropicProvider: Provider = {
  async chat(input: ChatInput): Promise<ChatOutput> {
    const { sdk, client } = await createClient(input);

    const tools: Anthropic.Tool[] = input.tools.map((tool, index) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema as Anthropic.Tool["input_schema"],
      // Tools render first. The list changes with the workspace mode and with
      // what can be offered (a result to explain or read), so this
      // breakpoint pays off only across questions with the same tools.
      ...(index === input.tools.length - 1
        ? { cache_control: { type: "ephemeral" as const } }
        : {}),
    }));

    const system: Anthropic.TextBlockParam[] = input.system.map(
      (text, index) => ({
        type: "text",
        text,
        // The rules pack is stable across workspaces; the second block
        // (workspace facts, schema, examples) across questions in one
        // workspace. Later blocks hold situational rules and are not cached.
        ...(index <= 1
          ? { cache_control: { type: "ephemeral" as const } }
          : {}),
      })
    );

    // `effort` and summarized thinking need a recent model; older ones reject
    // them and get the same request without. Default "low": picking an
    // algorithm is a routing decision, not deep reasoning. "none" (a request
    // whose decisions were made already) is "low" here: thinking cannot be
    // switched off on current models.
    const effort =
      input.reasoning === "none" || !input.effort || input.effort === "none"
        ? "low"
        : input.effort;
    // Earlier turns come first and only grow at the end, so everything up
    // to the message before the last is the same as in the previous
    // question's request: the fourth breakpoint (of four) goes there.
    const cached = input.messages.length - 2;
    const messages: Anthropic.MessageParam[] = input.messages.map(
      (message, index) =>
        index === cached
          ? {
              role: message.role,
              content: [
                {
                  type: "text",
                  text: message.content,
                  cache_control: { type: "ephemeral" as const },
                },
              ],
            }
          : message
    );

    const request = (withEffort: boolean) =>
      client.messages.create(
        {
          model: input.model,
          max_tokens: MAX_TOKENS,
          system,
          tools,
          messages,
          // The summary is what the user sees under "model reasoning".
          ...(withEffort
            ? {
                output_config: { effort },
                thinking: {
                  type: "adaptive" as const,
                  display: "summarized" as const,
                },
              }
            : {}),
        },
        { signal: input.signal }
      );

    try {
      try {
        return normalizeAnthropicMessage(await request(true));
      } catch (error) {
        // Older models reject `effort`; the request is otherwise valid for them.
        if (
          error instanceof sdk.default.BadRequestError &&
          /effort|output_config|thinking|display/i.test(error.message)
        ) {
          return normalizeAnthropicMessage(await request(false));
        }
        throw error;
      }
    } catch (error) {
      throw toProviderError(sdk, error);
    }
  },

  async listModels(endpoint: Endpoint): Promise<string[]> {
    const { sdk, client } = await createClient(endpoint);
    try {
      const ids: string[] = [];
      for await (const model of client.models.list(
        { limit: 100 },
        { signal: endpoint.signal }
      )) {
        ids.push(model.id);
      }
      return ids;
    } catch (error) {
      throw toProviderError(sdk, error);
    }
  },
};
