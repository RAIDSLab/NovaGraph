import { makeAutoObservable } from "mobx";
import { toast } from "sonner";

import type { AiEffort, AiStatus } from "../../../shared/ai-protocol";

import { AI_FRAME_ORIGIN } from "./config";
import {
  contextWindow as windowOf,
  type ContextWindow,
} from "./context-window";
import { AiFrameClient, type FrameProblem } from "./frame-client";
import type { AlgorithmToolMode } from "./tools/algorithm-tools";
import type { QueryExampleMode } from "./assistant";
import { PROMPT_STYLES, type PromptStyle } from "./rules";
import { totals, UsageLog, type UsageEntry } from "./usage-log";

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export const SHARE_RESULTS_KEY = "novagraph.ai-assist.share-results";

/**
 * How algorithms are offered to the model. One `run_algorithm` tool is the
 * default: on the evaluation it routed as well as one tool per algorithm
 * (45/45 with qwen3.5 4B) with about half the input tokens. Set this key to
 * "per-algorithm" in localStorage to go back.
 */
export const ALGORITHM_TOOLS_KEY = "novagraph.ai-assist.algorithm-tools";

export function readAlgorithmToolMode(
  storage: Pick<Storage, "getItem"> | null
): AlgorithmToolMode {
  try {
    return storage?.getItem(ALGORITHM_TOOLS_KEY) === "per-algorithm"
      ? "per-algorithm"
      : "single";
  } catch {
    return "single";
  }
}

/**
 * How worked queries are offered (see `QueryExampleMode`). "both" by default:
 * on the evaluation (qwen3.5 4B, 3 runs each) it drafted 86.7% of queries
 * right, against 85.7% for "picked" and 81.9% for "all", with slightly fewer
 * input tokens than "all". Set "all" or "picked" in localStorage to compare.
 */
export const QUERY_EXAMPLES_KEY = "novagraph.ai-assist.query-examples";

export function readQueryExampleMode(
  storage: Pick<Storage, "getItem"> | null
): QueryExampleMode {
  try {
    const value = storage?.getItem(QUERY_EXAMPLES_KEY);
    return value === "picked" || value === "all" ? value : "both";
  } catch {
    return "both";
  }
}

/**
 * Which rules style a model gets, by tier: "auto" (the default: the compact
 * rules for local models, the full rules for cloud models), or one style
 * for every model. Set in localStorage to compare; see `PromptStyle`.
 */
export const PROMPT_STYLE_KEY = "novagraph.ai-assist.prompt-style";

export type PromptStyleSetting = "auto" | PromptStyle;

export function readPromptStyle(
  storage: Pick<Storage, "getItem"> | null
): PromptStyleSetting {
  try {
    const value = storage?.getItem(PROMPT_STYLE_KEY);
    return PROMPT_STYLES.includes(value as PromptStyle)
      ? (value as PromptStyle)
      : "auto";
  } catch {
    return "auto";
  }
}

/** The style for a model of this tier. */
export const styleFor = (
  setting: PromptStyleSetting,
  local: boolean
): PromptStyle => (setting === "auto" ? (local ? "compact" : "full") : setting);

/**
 * Who may write custom algorithms (tier 3): "all" (the default: local and
 * remote models), "cloud" (remote models only) or "off". Local models are not
 * held back by default: every draft is compiled, test-run on a sample graph
 * and reviewed by the user before it runs, and the result is marked as
 * unverified.
 */
export const CUSTOM_ALGORITHMS_KEY = "novagraph.ai-assist.custom-algorithms";
export type CustomAlgorithmMode = "off" | "cloud" | "all";

export function readCustomAlgorithmMode(
  storage: Pick<Storage, "getItem"> | null
): CustomAlgorithmMode {
  try {
    const value = storage?.getItem(CUSTOM_ALGORITHMS_KEY);
    return value === "off" || value === "cloud" ? value : "all";
  } catch {
    return "all";
  }
}

export const customAlgorithmsAllowed = (
  mode: CustomAlgorithmMode,
  local: boolean
) => mode === "all" || (mode === "cloud" && !local);

/**
 * Whether results may be sent to the model, separately for models on this
 * computer and for remote ones. Local is on by default (nothing leaves the
 * machine); remote is off until the user turns it on.
 */
export type ShareResults = { local: boolean; cloud: boolean };
export const DEFAULT_SHARE_RESULTS: ShareResults = {
  local: true,
  cloud: false,
};

export function readShareResults(
  storage: Pick<Storage, "getItem"> | null
): ShareResults {
  try {
    const raw = storage?.getItem(SHARE_RESULTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<ShareResults>) : {};
    return {
      local:
        typeof parsed.local === "boolean"
          ? parsed.local
          : DEFAULT_SHARE_RESULTS.local,
      cloud:
        typeof parsed.cloud === "boolean"
          ? parsed.cloud
          : DEFAULT_SHARE_RESULTS.cloud,
    };
  } catch {
    return { ...DEFAULT_SHARE_RESULTS };
  }
}

const CONTEXT_MODELS_KEY = "novagraph.ai.contextModels";

/** What was measured about a model's context: never any content. */
type ModelContext = { window?: number; charsPerToken?: number };

function readContextModels(
  storage: Pick<Storage, "getItem"> | null
): Record<string, ModelContext> {
  try {
    const raw = storage?.getItem(CONTEXT_MODELS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, ModelContext>)
      : {};
  } catch {
    return {};
  }
}

class AiAssistStore {
  /** Null until the frame has connected. */
  status: AiStatus | null = null;
  problem: FrameProblem | null = null;
  settingsOpen = false;
  usage: readonly UsageEntry[] = [];
  shareResults: ShareResults = readShareResults(browserStorage());
  /**
   * Per model: the context window the frame reported and the characters per
   * token measured on its replies, so the next request is sized for it.
   */
  contextModels: Record<string, ModelContext> =
    readContextModels(browserStorage());
  readonly algorithmTools: AlgorithmToolMode =
    readAlgorithmToolMode(browserStorage());
  readonly queryExamples: QueryExampleMode =
    readQueryExampleMode(browserStorage());
  readonly customAlgorithms: CustomAlgorithmMode =
    readCustomAlgorithmMode(browserStorage());
  readonly promptStyle: PromptStyleSetting = readPromptStyle(browserStorage());
  readonly client: AiFrameClient | null;
  private readonly log = new UsageLog(browserStorage());

  constructor() {
    this.client = AI_FRAME_ORIGIN
      ? new AiFrameClient(
          AI_FRAME_ORIGIN,
          (status, saved) => {
            this.setStatus(status);
            // Saving in the frame finishes the job the dialog was opened for.
            if (saved && status?.configured) {
              this.closeSettings();
              toast.success(`AI assist is using ${status.model}.`);
            }
          },
          (problem) => this.setProblem(problem)
        )
      : null;
    this.usage = this.log.list();
    makeAutoObservable<this, "log">(this, { client: false, log: false });
  }

  get ready() {
    return this.status?.configured === true;
  }

  /** The setting that applies to the model currently configured. */
  get resultsShared() {
    if (!this.status?.configured) return false;
    return this.status.local
      ? this.shareResults.local
      : this.shareResults.cloud;
  }

  setResultsShared(shared: boolean) {
    const key = this.status?.local ? "local" : "cloud";
    this.shareResults = { ...this.shareResults, [key]: shared };
    try {
      browserStorage()?.setItem(
        SHARE_RESULTS_KEY,
        JSON.stringify(this.shareResults)
      );
    } catch {
      // The choice still applies for this session.
    }
  }

  /** The current model's context window, as best known. */
  get contextWindow(): ContextWindow {
    const model = this.status?.model ?? null;
    return windowOf(model, model ? this.contextModels[model]?.window : null);
  }

  /** Characters per token measured for the current model, if any. */
  get charsPerToken(): number | null {
    const model = this.status?.model;
    return (model && this.contextModels[model]?.charsPerToken) || null;
  }

  /**
   * Learn from one reply: the window the frame reported, and the ratio of
   * characters sent to tokens counted (smoothed, so one odd request does
   * not swing it).
   */
  noteContext(model: string, window: number | null, ratio: number | null) {
    if (!model || (window === null && ratio === null)) return;
    const known = this.contextModels[model] ?? {};
    const next: ModelContext = {
      ...known,
      ...(window ? { window } : {}),
      ...(ratio
        ? {
            charsPerToken: known.charsPerToken
              ? known.charsPerToken * 0.7 + ratio * 0.3
              : ratio,
          }
        : {}),
    };
    this.contextModels = { ...this.contextModels, [model]: next };
    try {
      browserStorage()?.setItem(
        CONTEXT_MODELS_KEY,
        JSON.stringify(this.contextModels)
      );
    } catch {
      // Kept for this session.
    }
  }

  get usageTotals() {
    return totals(this.usage);
  }

  setStatus(status: AiStatus | null) {
    this.status = status;
  }

  setProblem(problem: FrameProblem | null) {
    this.problem = problem;
  }

  recordUsage(entry: UsageEntry) {
    this.log.add(entry);
    this.usage = this.log.list();
  }

  clearUsage() {
    this.log.clear();
    this.usage = this.log.list();
  }

  exportUsage() {
    return this.log.export();
  }

  /** Switch model and effort from the chat panel; see AiFrameClient.select. */
  selectModel(model: string, effort: AiEffort | null) {
    this.client?.select(model, effort);
  }

  openSettings() {
    this.settingsOpen = true;
  }

  closeSettings() {
    this.settingsOpen = false;
  }
}

export const aiAssist = new AiAssistStore();
