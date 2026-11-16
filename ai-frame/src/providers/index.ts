import type { AiProviderKind } from "../../../shared/ai-protocol";

import { anthropicProvider } from "./anthropic";
import { openAiCompatibleProvider } from "./openai-compatible";
import type { Provider } from "./types";

export function providerFor(kind: AiProviderKind): Provider {
  return kind === "anthropic" ? anthropicProvider : openAiCompatibleProvider;
}
