import type { HistoryTurn } from "./prompt-format";

/**
 * The context of a question is the whole conversation, as in an agent:
 * every earlier turn goes with it, in full (queries, parameters, plans,
 * replies). Only when the request would not fit the model's context window
 * are the oldest turns shortened to one line, and then left out, newest
 * kept longest. This file sizes requests and decides what fits; it reads
 * no content beyond lengths.
 */

/** Where the context window size came from. */
export type WindowSource = "model" | "known" | "assumed";

export type ContextWindow = { tokens: number; source: WindowSource };

/** Assumed when the frame reports nothing and the model is not known. */
export const ASSUMED_WINDOW = 32_768;

/**
 * Context windows of model families, for when the frame does not report
 * one (it does for Ollama's num_ctx, a CLI, and models it listed). Checked
 * in order; the first matching prefix wins.
 */
const KNOWN_WINDOWS: [RegExp, number][] = [
  // Claude Code's 1M variants ("sonnet[1m]") before the 200k default.
  [/\[1m\]/i, 1_000_000],
  [/claude|sonnet|opus|haiku|fable/i, 200_000],
  [/gpt-4\.1/i, 1_047_576],
  [/gpt-5/i, 400_000],
  [/gpt-4o/i, 128_000],
  [/^o[34]\b/i, 200_000],
  [/gemini/i, 1_048_576],
  // Conservative: the smallest window of the family's current models.
  [/deepseek/i, 128_000],
  [/glm/i, 128_000],
  [/minimax/i, 200_000],
];

/**
 * A command-line agent used through the bridge with its own default model
 * ("claude", "codex", "agy", "cursor" with nothing after the colon).
 */
const CLI_DEFAULT_WINDOWS: Record<string, number> = {
  claude: 200_000,
  codex: 400_000,
  agy: 1_048_576,
  // Cursor's "auto" picks among models; the smallest common window.
  cursor: 200_000,
};

/**
 * The model's context window. Model names come as the provider spells them
 * ("claude-sonnet-4-5", "openai/gpt-4o-mini") or, for a CLI through the
 * bridge, as "claude:sonnet", "codex:gpt-5" or just "codex".
 */
export function contextWindow(
  model: string | null,
  reported: number | null | undefined
): ContextWindow {
  if (typeof reported === "number" && reported > 0) {
    return { tokens: reported, source: "model" };
  }
  const full = (model ?? "").trim();
  const [head, ...rest] = full.split(":");
  const cli =
    head.toLowerCase() in CLI_DEFAULT_WINDOWS ? head.toLowerCase() : null;
  const name = (cli ? rest.join(":") : full).replace(/^.*\//, "");
  const known = KNOWN_WINDOWS.find(([pattern]) => pattern.test(name));
  if (known) return { tokens: known[1], source: "known" };
  if (cli) return { tokens: CLI_DEFAULT_WINDOWS[cli], source: "known" };
  return { tokens: ASSUMED_WINDOW, source: "assumed" };
}

/**
 * Characters per token before any reply has reported a count: English
 * prose is about 4, JSON schemas and Cypher nearer 3.
 */
export const DEFAULT_CHARS_PER_TOKEN = 3.5;

export const estimateTokens = (chars: number, charsPerToken: number) =>
  Math.ceil(chars / charsPerToken);

/**
 * Characters per token measured on a real request: what was sent against
 * what the provider counted. Null when the count is missing or implausible.
 */
export function measuredCharsPerToken(
  chars: number,
  inputTokens: number | null | undefined
): number | null {
  if (!inputTokens || inputTokens <= 0 || chars <= 0) return null;
  const ratio = chars / inputTokens;
  return ratio >= 1.5 && ratio <= 8 ? ratio : null;
}

/** Everything a request sends to the model, in characters. */
export function requestChars(request: {
  system: readonly string[];
  tools: readonly unknown[];
  messages: readonly { content: string }[];
}): number {
  return (
    request.system.reduce((total, block) => total + block.length, 0) +
    JSON.stringify(request.tools).length +
    request.messages.reduce((total, m) => total + m.content.length, 0)
  );
}

/**
 * Kept free for the answer and for the messages a question may add (a
 * repair, a read): a share of the window, at least 2k and at most 16k
 * tokens.
 */
export const answerReserve = (window: number) =>
  Math.min(16_384, Math.max(2048, Math.round(window * 0.15)));

/** How each earlier turn goes into the earlier turns. */
export type TurnLevel = "full" | "brief" | "omitted";

export type FittedHistory = {
  /** The turns that go, oldest first; brief ones have no `detail`. */
  turns: HistoryTurn[];
  full: number;
  brief: number;
  omitted: number;
};

/** The characters one turn takes in the earlier turns, at a level. */
export function turnChars(turn: HistoryTurn, level: "full" | "brief"): number {
  const said = level === "full" && turn.detail ? turn.detail : turn.summary;
  // "user: …\nassistant: …" and the blank line between turns.
  return turn.question.length + said.length + 20;
}

/**
 * The conversation that fits `budget` characters. Newest turns first: each
 * goes in full while that fits, then as its one-line summary, and once
 * even that does not fit, it and every older turn are left out. A null
 * budget (no window known, as in the evaluation) keeps everything in full.
 */
export function fitHistory(
  history: readonly HistoryTurn[],
  budget: number | null
): FittedHistory {
  if (budget === null) {
    return { turns: [...history], full: history.length, brief: 0, omitted: 0 };
  }
  let left = Math.max(0, budget);
  const kept: HistoryTurn[] = [];
  let full = 0;
  let brief = 0;
  let shortening = false;
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    const whole = turnChars(turn, "full");
    if (!shortening && whole <= left) {
      kept.unshift(turn);
      left -= whole;
      if (turn.detail) full++;
      else brief++;
      continue;
    }
    // From here on older turns are never fuller than newer ones.
    shortening = true;
    const short = turnChars(turn, "brief");
    if (short > left) break;
    kept.unshift({ question: turn.question, summary: turn.summary });
    left -= short;
    brief++;
  }
  return { turns: kept, full, brief, omitted: history.length - kept.length };
}

/** What one request took, by part, in estimated tokens. */
export type ContextReport = {
  window: number;
  windowSource: WindowSource;
  charsPerToken: number;
  /** Measured on an earlier reply of this model, not the default. */
  calibrated: boolean;
  /** The whole first request of the question. */
  total: number;
  parts: {
    /** Rules and tool definitions: the same for every question. */
    rules: number;
    /** Workspace facts, schema and query examples. */
    workspace: number;
    /** Earlier turns of this conversation. */
    conversation: number;
    /** Results, focus, examples and the question itself. */
    question: number;
  };
  turns: { full: number; brief: number; omitted: number };
};
