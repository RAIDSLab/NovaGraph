import type { AiProviderKind } from "../../../shared/ai-protocol";

import { anthropicProvider } from "./anthropic";
import { localCliProvider } from "./local-cli";
import {
  createOpenAiCompatibleProvider,
  openAiCompatibleProvider,
} from "./openai-compatible";
import type { Provider } from "./types";

/** Z.AI turns thinking on and off with `thinking: { type }`. */
const zaiProvider = createOpenAiCompatibleProvider({ effortParam: "thinking" });

export function providerFor(kind: AiProviderKind): Provider {
  if (kind === "anthropic") return anthropicProvider;
  if (kind === "cli") return localCliProvider;
  if (kind === "zai") return zaiProvider;
  return openAiCompatibleProvider;
}
