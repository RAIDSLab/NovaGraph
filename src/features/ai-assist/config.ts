import { normalizeOrigin } from "../../../shared/ai-protocol";

/**
 * Origin of the AI frame, fixed at build time. Without it AI assist does not
 * exist in the UI at all: no entry points, no iframe, no extra code loaded.
 */
export const AI_FRAME_ORIGIN = normalizeOrigin(
  import.meta.env?.VITE_AI_FRAME_ORIGIN
);

export const isAiAssistAvailable = () => AI_FRAME_ORIGIN !== null;
