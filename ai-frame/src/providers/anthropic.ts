import type Anthropic from "@anthropic-ai/sdk";

import {
  ProviderError,
  type ChatInput,
  type ChatOutput,
  type Endpoint,
  type Provider,
} from "./types";

const MAX_TOKENS = 8000;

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
    return new ProviderError(code, error.message);
  }
  return new ProviderError("provider", "Unexpected error calling Anthropic");
}

export function normalizeAnthropicMessage(message: {
  content: Anthropic.ContentBlock[];
  stop_reason: Anthropic.StopReason | null;
  model: string;
}): ChatOutput {
  if (message.stop_reason === "refusal") {
    throw new ProviderError("refused", "The model declined this request");
  }
  let text = "";
  let toolCall: ChatOutput["toolCall"] = null;
  for (const block of message.content) {
    if (block.type === "text") text += block.text;
    else if (block.type === "tool_use" && !toolCall) {
      toolCall = { name: block.name, input: block.input };
    }
  }
  if (!toolCall && !text && message.stop_reason === "max_tokens") {
    throw new ProviderError("provider", "The model ran out of output tokens");
  }
  return { toolCall, text: text.trim(), model: message.model };
}

export const anthropicProvider: Provider = {
  async chat(input: ChatInput): Promise<ChatOutput> {
    const { sdk, client } = await createClient(input);

    const tools: Anthropic.Tool[] = input.tools.map((tool, index) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema as Anthropic.Tool["input_schema"],
      // Tools render first and never change between requests; cache them.
      ...(index === input.tools.length - 1
        ? { cache_control: { type: "ephemeral" as const } }
        : {}),
    }));

    const system: Anthropic.TextBlockParam[] = input.system.map(
      (text, index) => ({
        type: "text",
        text,
        // Only the first block (the rules pack) is stable across workspaces.
        ...(index === 0
          ? { cache_control: { type: "ephemeral" as const } }
          : {}),
      })
    );

    const request = (withEffort: boolean) =>
      client.messages.create(
        {
          model: input.model,
          max_tokens: MAX_TOKENS,
          system,
          tools,
          messages: input.messages,
          // Picking an algorithm is a routing decision, not deep reasoning.
          ...(withEffort ? { output_config: { effort: "low" as const } } : {}),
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
          /effort|output_config/i.test(error.message)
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
