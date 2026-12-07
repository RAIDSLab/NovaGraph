import type {
  AiCallMeta,
  AiChatMessage,
  AiToolCall,
  AiReasoning,
  AiToolChoice,
  AiToolDefinition,
} from "../../../shared/ai-protocol";
import {
  DRAFT_ALGORITHM_TOOL,
  EDGE_TABLES_KEY,
  buildAlgorithmSpecTool,
  matchEdgeTables,
  readAlgorithmSpec,
  type AlgorithmDraft,
  type AlgorithmSpec,
} from "../custom-algorithms/draft-tool";
import {
  generateAlgorithm,
  specSection,
  type GenerateDeps,
  type GraphFacts,
} from "../custom-algorithms/generate";

import {
  answerReserve,
  DEFAULT_CHARS_PER_TOKEN,
  estimateTokens,
  fitHistory,
  requestChars,
  type ContextReport,
  type ContextWindow,
} from "./context-window";
import { inspectCypherDraft } from "./cypher-guard";
import { condenseKuzuError } from "./kuzu-error";
import {
  buildQueryExamples,
  describeGraphSchema,
  hasEdgeWeights,
  sampleKeysOf,
  sampleValuesOf,
  type GraphSchemaSource,
} from "./graph-schema";
import type { ReadRequest } from "./result-reader";
import {
  buildPatternExamples,
  detectPatterns,
  examplesFor,
  type QueryPattern,
} from "./query-patterns";
import {
  MAX_READS,
  MAX_READS_CAP,
  READ_TOOL_NAME,
  buildReadTool,
  readReadRequest,
} from "./tools/read-tool";
import {
  conversationSection,
  historyMessages,
  focusSection,
  readCallMessage,
  readResultMessage,
  contextBlock,
  questionMessage,
  repairMessage,
  routingCheckMessage,
  taskMessage,
  toolCallMessage,
  type EarlierResult,
  type FocusNode,
  type HistoryTurn,
  type MessageContext,
  type Meter,
} from "./prompt-format";
import type { NodeLike } from "./resolve-node";
import { routingCheck } from "./routing-check";
import {
  CUSTOM_ALGORITHM_ROUTING,
  CUSTOM_ALGORITHM_TABLES,
  CUSTOM_RESULT_GUIDANCE,
  OUTDATED_RESULT_GUIDANCE,
  PLAN_MODE_RULES,
  rulesFor,
  withRequestResult,
  type PromptStyle,
} from "./rules";
import {
  buildAlgorithmTools,
  buildRunAlgorithmTool,
  type AlgorithmToolMode,
  REASON_KEY,
  type AlgorithmLike,
} from "./tools/algorithm-tools";
import { CYPHER_TOOL_NAME, cypherTool } from "./tools/cypher-tool";
import {
  MAX_PLAN_MODE_STEPS,
  MAX_PLAN_STEPS,
  PLAN_TOOL_NAME,
  buildPlanTool,
  readPlan,
  type PlanStep,
} from "./tools/plan-tool";
import {
  EXPLAIN_TOOL_NAME,
  explainTool,
  readExplanation,
  type NextStep,
} from "./tools/explain-tool";
import type { ResultSummary } from "./result-summary";
import {
  MAX_REPLY_OPTIONS,
  readReply,
  REPLY_TOOL_NAME,
  replyTool,
  type ReplyKind,
  type ReplyNeeds,
} from "./tools/reply-tool";
import {
  readResultRequest,
  REQUEST_RESULT_TOOL_NAME,
  requestResultTool,
} from "./tools/request-result-tool";
import { interpretAlgorithmCall, type AlgorithmProposal } from "./validate";

export type AssistRules = {
  base: string;
  baseCompact: string;
  /** Needed only for the descriptive style. */
  baseDescriptive?: string;
  cypher: string;
};

export type AssistContext<T extends AlgorithmLike = AlgorithmLike> = {
  rules: AssistRules;
  algorithms: readonly T[];
  graph: GraphSchemaSource & {
    nodes: readonly (NodeLike & { attributes?: Record<string, unknown> })[];
    /** Only counted (edges per table), for a custom algorithm's facts. */
    edges?: readonly { tableName: string }[];
  };
  /** Persistent workspaces have a query editor; in-memory ones do not. */
  persistent: boolean;
  /** Use the short rules, for small local models with little context. */
  compact: boolean;
  /**
   * How the rules are written; without it, "compact" or "full" by
   * `compact`. With "descriptive", `compact` should be false.
   */
  style?: PromptStyle;
  /**
   * The rules v38 harness changes (default on): rules the app's checks
   * enforce left out, a read cap the model spends as it chooses, and a
   * budget line after reads and on repairs. Off reproduces v37 behaviour
   * for an evaluation baseline. Compact rules never use them.
   */
  lean?: boolean;
  /**
   * Leave the Cypher rules out of the first request and send them only with
   * a repair, when a draft was rejected (rules v39). Saves them on every
   * question that a draft does not need or gets right. Off by default.
   */
  cypherRulesOnDemand?: boolean;
  /** One `run_algorithm` tool (the default) or one tool per algorithm. */
  algorithmTools?: AlgorithmToolMode;
  /** Earlier turns of this conversation, oldest first: all of them. */
  history?: readonly HistoryTurn[];
  /**
   * An explanation of an earlier draft (how it was written, why this
   * algorithm) that the user is following up on. Sent only then.
   */
  explanation?: string | null;
  /** Set by `fitContext`: older turns left out of `history`. */
  historyOmitted?: number;
  /**
   * The model's context window. The conversation is fitted into it (see
   * context-window.ts); without one every turn goes in full.
   */
  contextWindow?: ContextWindow;
  /** Characters per token for this model, measured on an earlier reply. */
  charsPerToken?: number | null;
  /**
   * Whether result data goes with this request: the user's sharing setting,
   * or a one-time grant of a single result (then `result` is that result and
   * nothing else is shared).
   */
  resultsShared?: boolean;
  /**
   * Whether stored key values may appear in the schema and examples. Follows
   * the sharing setting; a one-time grant of a result does not extend to it.
   * Defaults to `resultsShared`.
   */
  sampleKeysShared?: boolean;
  /**
   * Results the model may ask for with `request_result` when nothing is
   * shared: numbers and kinds only, never contents.
   */
  availableResults?: readonly AvailableResult[];
  /** The result currently shown, already summarised. Sent only when shared. */
  result?: ResultSummary | null;
  /** Briefs of earlier results in this conversation. Sent only when shared. */
  earlierResults?: readonly EarlierResult[];
  /** Nodes the conversation is about; the caller drops result-derived ones when not shared. */
  focus?: readonly FocusNode[];
  /** How worked queries are offered; see `QueryExampleMode`. */
  queryExamples?: QueryExampleMode;
  /**
   * Compiling and test-running generated algorithms. When present, the model
   * may write one with `draft_algorithm` (tier 3); when absent it is not
   * offered.
   */
  customAlgorithms?: Omit<GenerateDeps, "chat"> | null;
  /**
   * Fix a custom algorithm that failed when the user ran it: the code is
   * rewritten from its draft and the error, without asking the model what
   * to do first. Needs `customAlgorithms`.
   */
  customRepair?: CustomRepair;
  /**
   * The user turned plan mode on: the answer is a plan to approve (or a
   * question back), never an action.
   */
  planMode?: boolean;
  /**
   * Stops work that does not go through `chat` (compiling and test-running
   * a generated algorithm) when the user cancels.
   */
  signal?: AbortSignal;
};

/** A custom algorithm that failed on the user's graph, to be fixed. */
export type CustomRepair = {
  /** The question it was written for. */
  question: string;
  draft: AlgorithmDraft;
  reason: string;
  /** What went wrong when it ran, as the user saw it. */
  problem: string;
};

/**
 * "all": every example in the cached system block (the original layout).
 * "picked": two general examples in the system block, plus the examples for
 * this question's pattern in the user message (all of them when no pattern
 * matches). "both": all examples in the system block plus the picked ones.
 */
export type QueryExampleMode = "all" | "picked" | "both";

/** A result the user could send: `Result 3: Page Rank (algorithm)`. */
export type AvailableResult = {
  index: number;
  label: string;
  /** The result on screen (or pinned): what "this result" means. */
  onScreen?: boolean;
  /** Computed before the graph was last edited. */
  outdated?: true;
};

/** System-block examples kept in "picked" mode: neighbours and a ranking. */
const GENERAL_EXAMPLES = 2;

export type ChatRequest = {
  system: string[];
  tools: AiToolDefinition[];
  messages: AiChatMessage[];
  /** "required" when the answer must be a tool call; default "auto". */
  toolChoice?: AiToolChoice;
  /** "none" asks the model not to think first (see AiRequest). */
  reasoning?: AiReasoning;
};

export type ChatReply = {
  toolCall: AiToolCall | null;
  text: string;
  /** The model's reasoning or a summary of it, when the provider returns one. */
  reasoning?: string | null;
  meta: AiCallMeta;
};

export type ChatFn = (request: ChatRequest) => Promise<ChatReply>;

export type ExplainFn = (
  query: string
) => Promise<{ ok: true } | { ok: false; error: string }>;

/**
 * Ways a reply broke the response format in the rules. Each is handled (the
 * user still gets something sensible) and recorded, so a model that drifts
 * from the format shows up in the usage log and the evaluation.
 */
export type FormatViolation =
  | "plain-text"
  | "empty-reply"
  | "multiple-tool-calls"
  | "unknown-tool"
  | "query-tool-unavailable"
  | "invalid-reply-arguments"
  | "missing-reason"
  | "missing-explanation"
  | "unexpected-repair-reply"
  | "explain-without-result"
  | "invalid-explanation"
  | "next-steps-in-summary"
  | "read-without-result"
  | "too-many-reads"
  | "invalid-plan"
  | "plan-step-unavailable"
  | "custom-algorithm-unavailable"
  | "missing-edge-tables"
  | "single-step-plan"
  | "invalid-result-request"
  | "explain-as-request"
  | "truncated";

/** One thing the assistant did, for the "process" view. */
export type AssistStep = {
  kind: "model" | "nodes" | "check" | "repair" | "read";
  status: "ok" | "warn" | "fail";
  text: string;
};

/** Where a running request is, for the progress indicator. */
export type AssistStage =
  | "model"
  | "checking"
  | "repairing"
  // A custom algorithm: the request that writes the code, and its repairs.
  | "writing"
  | "fixing";

/** What happened during one `runAssist`, filled in as it goes. */
export type AssistTrace = {
  calls: AiCallMeta[];
  violations: FormatViolation[];
  /** Repair requests sent after Kuzu rejected a draft. */
  repairs: number;
  /** Results of checking drafts with Kuzu (planned, not run), in order. */
  explains: boolean[];
  steps: AssistStep[];
  /** Reasoning text per call that returned any. */
  reasoning: string[];
  /** Characters of result data sent through `read_result`. */
  readChars: number;
  /** How the first request of the question used the context window. */
  context?: ContextReport;
};

export const newTrace = (): AssistTrace => ({
  calls: [],
  violations: [],
  repairs: 0,
  explains: [],
  steps: [],
  reasoning: [],
  readChars: 0,
});

export type AssistOutcome<T extends AlgorithmLike = AlgorithmLike> =
  | { kind: "algorithm"; proposal: AlgorithmProposal<T>; reason: string }
  | {
      kind: "cypher";
      query: string;
      explanation: string;
      reason: string;
      warning: string | null;
    }
  | {
      kind: "message";
      replyKind: ReplyKind | "unformatted";
      text: string;
      options: string[];
      needs: ReplyNeeds | null;
    }
  | {
      kind: "explanation";
      summary: string;
      findings: string[];
      nextSteps: NextStep[];
      /** Title of the result that was explained. */
      about: string;
    }
  | { kind: "plan"; steps: PlanStep[]; reason: string }
  | {
      kind: "result-request";
      /** The result's number, as in <available_results>. */
      result: number;
      label: string;
      reason: string;
    }
  | {
      kind: "custom-algorithm";
      draft: AlgorithmDraft;
      /** Compiled and checked; the module the dialog runs. */
      wasm: Uint8Array;
      reason: string;
    }
  | { kind: "error"; message: string };

const queriesAvailable = (context: AssistContext) => context.persistent;

/**
 * Generated algorithms (tier 3) need the deps and a persistent workspace:
 * in-memory workspaces offer only the built-in algorithms.
 */
const customAlgorithmDeps = (context: AssistContext) =>
  context.persistent ? (context.customAlgorithms ?? null) : null;

/** The result to send: only with the user's permission, and only if there is one. */
const sharedResult = (context: AssistContext) =>
  context.resultsShared && context.result ? context.result : null;

/** The per-question context, with result data only when the user shares it. */
function messageContext(
  context: AssistContext,
  question?: string
): MessageContext {
  const shared = context.resultsShared === true;
  return {
    focus: context.focus,
    earlierResults: shared ? context.earlierResults : [],
    result: sharedResult(context),
    availableResults: offeredResults(context).map((r) => r.label),
    relevantExamples:
      question === undefined ? null : relevantExamples(question, context),
    explanation: context.explanation ?? null,
  };
}

const samplesShared = (context: AssistContext) =>
  (context.sampleKeysShared ?? context.resultsShared) === true;

const sampleKeys = (context: AssistContext) =>
  samplesShared(context) ? sampleKeysOf(context.graph.nodes) : undefined;

/** One stored value per text property, under the same permission as the keys. */
const sampleValues = (context: AssistContext) =>
  samplesShared(context) ? sampleValuesOf(context.graph.nodes) : undefined;

/** Results the model may ask for: only when none are shared. */
const offeredResults = (context: AssistContext) =>
  context.resultsShared ? [] : (context.availableResults ?? []);

/**
 * Small models often call explain_result or read_result although no result
 * was shared, instead of request_result. The intent is plain, so when
 * results are on offer this becomes a request for the one on screen (else
 * the newest); the user still decides whether it is sent.
 */
function requestInstead(
  context: AssistContext,
  trace: AssistTrace
): {
  kind: "result-request";
  result: number;
  label: string;
  reason: string;
} | null {
  const offered = offeredResults(context);
  if (offered.length === 0) return null;
  const chosen =
    offered.find((r) => r.onScreen) ??
    offered.reduce((a, b) => (b.index > a.index ? b : a));
  trace.violations.push("explain-as-request");
  trace.steps.push({
    kind: "check",
    status: "ok",
    text: `Asked you to send ${chosen.label}; nothing was sent`,
  });
  return {
    kind: "result-request",
    result: chosen.index,
    label: chosen.label,
    reason: "Answering this needs the result's contents.",
  };
}

/**
 * The Cypher rules write node keys as `KEY`. When every node table uses the
 * same primary-key property, the real one is put in, so a small model that
 * copies an example copies a property that exists.
 */
export function cypherRules(text: string, graph: GraphSchemaSource): string {
  const keys = new Set(graph.nodeTables.map((t) => t.primaryKey));
  if (keys.size !== 1) return text;
  const [key] = [...keys];
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return text;
  return text
    .replace(
      /In the examples below, `T`, `R` and `KEY` stand for a node table, a relationship table and the table's primary-key property: write the real names from `<graph_schema>`, never `KEY`\./,
      "In the examples below, `T` and `R` stand for a node table and a relationship table: write the real names from `<graph_schema>`."
    )
    .replace(
      /where KEY is that primary-key property/,
      `where ${key} is that primary-key property`
    )
    .replace(/\bKEY\b/g, key);
}

/** The patterns detected for a question, when examples are picked at all. */
export function questionPatterns(
  question: string,
  context: AssistContext
): QueryPattern[] {
  if ((context.queryExamples ?? "all") === "all") return [];
  if (!queriesAvailable(context)) return [];
  return detectPatterns(question, context.graph.edgeTables);
}

function relevantExamples(
  question: string,
  context: AssistContext
): string | null {
  const mode = context.queryExamples ?? "all";
  if (mode === "all" || !queriesAvailable(context)) return null;
  const keys = sampleKeys(context);
  const library = buildPatternExamples(context.graph, keys);
  const patterns = questionPatterns(question, context);
  const picked = examplesFor(
    patterns,
    mode === "both"
      ? // The system block already has these; send only what is new.
        library.filter(
          (e) =>
            !(buildQueryExamples(context.graph, keys) ?? "").includes(e.query)
        )
      : library
  );
  if (picked) return picked;
  return mode === "picked"
    ? library.map((e) => `${e.title}:\n${e.query}`).join("\n\n") || null
    : null;
}

/** The system block's examples for the mode. */
function systemExamples(context: AssistContext): string | null {
  const all = buildQueryExamples(context.graph, sampleKeys(context));
  if (!all || context.queryExamples !== "picked") return all;
  return all.split("\n\n").slice(0, GENERAL_EXAMPLES).join("\n\n");
}

/** The rules style for this context. */
export function promptStyle(context: AssistContext): PromptStyle {
  return context.style ?? (context.compact ? "compact" : "full");
}

/** Reads allowed for one question: fixed for small models, a cap otherwise. */
export const maxReads = (context: AssistContext) =>
  isLean(context) ? MAX_READS_CAP : MAX_READS;

/** Whether the v38 harness changes apply; see `AssistContext.lean`. */
export const isLean = (context: AssistContext) =>
  context.lean !== false && promptStyle(context) !== "compact";

/** The Cypher rules for this context's style and graph. */
function cypherRulesFor(context: AssistContext): string {
  return cypherRules(
    rulesFor(
      context.rules.cypher,
      isLean(context) ? promptStyle(context) : "compact"
    ),
    context.graph
  );
}

/**
 * The request a repair builds on. With the Cypher rules on demand, they are
 * added to the first system block here, where they would have been.
 */
function repairBase(request: ChatRequest, context: AssistContext): ChatRequest {
  if (!context.cypherRulesOnDemand) return request;
  const [rules, ...rest] = request.system;
  return {
    ...request,
    system: [`${rules}\n\n${cypherRulesFor(context)}`, ...rest],
  };
}

/** What the calls for this question have used so far, for the model. */
function meterOf(trace: AssistTrace, extra: Partial<Meter> = {}): Meter {
  const sum = (key: "inputTokens" | "outputTokens") => {
    const values = trace.calls
      .map((c) => c.usage?.[key])
      .filter((v): v is number => typeof v === "number");
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  return {
    calls: trace.calls.length,
    inputTokens: sum("inputTokens"),
    outputTokens: sum("outputTokens"),
    seconds: trace.calls.reduce((s, c) => s + c.latencyMs, 0) / 1000,
    ...extra,
  };
}

/**
 * Everything sent to the model, laid out by prompt-format. Tools and the
 * rules pack come first; they change with the workspace mode and with what
 * can be offered (a result to explain or read, results to request), so a
 * provider's cache helps across questions with the same set. The second
 * system block carries the workspace facts and the schema, with stored key
 * values only when the user shares results.
 */
export function buildRequest(
  question: string,
  context: AssistContext
): ChatRequest {
  const withQueries = queriesAvailable(context);
  const style = promptStyle(context);
  const descriptive = style === "descriptive";
  if (descriptive && !context.rules.baseDescriptive) {
    throw new Error("The descriptive rules were not given.");
  }
  const base = rulesFor(
    style === "compact"
      ? context.rules.baseCompact
      : descriptive
        ? context.rules.baseDescriptive!
        : context.rules.base,
    isLean(context) ? style : "compact"
  );
  const requestable = offeredResults(context).length > 0;
  // Cloud models get a fixed prefix the provider can cache: every tool the
  // workspace can ever offer, and the same rules, whatever is shared or on
  // offer now; the rules and the app's checks say when each one applies.
  // Compact (local) prompts keep the evaluated conditional form: with the
  // request_result lines always in, a 4B model routed more paths to Cypher.
  const stable = context.compact !== true;
  // The descriptive rules describe request_result themselves.
  const rules = [
    !descriptive && (requestable || stable)
      ? withRequestResult(base, context.compact === true)
      : base,
  ];
  /** Rules for the situation now; outside the cached prefix when stable. */
  const situational = stable ? [] : rules;
  const single = context.algorithmTools === "single";
  const tools = single
    ? [buildRunAlgorithmTool(context.algorithms, context.compact)]
    : buildAlgorithmTools(context.algorithms, context.compact);
  if (single) rules.push(SINGLE_TOOL_NOTE);
  const custom = customAlgorithmDeps(context) !== null;
  const edgeTableNames = context.graph.edgeTables.map((t) => t.tableName);
  // Before the Cypher rules: read last, it pulled built-in questions to
  // custom code (rules v24).
  // Routing advice; the descriptive rules state the facts it rests on.
  if (custom && !descriptive) rules.push(CUSTOM_ALGORITHM_ROUTING);
  if (custom && edgeTableNames.length > 1) rules.push(CUSTOM_ALGORITHM_TABLES);
  if (withQueries) {
    if (!context.cypherRulesOnDemand) rules.push(cypherRulesFor(context));
    tools.push(cypherTool);
  }
  const shared = sharedResult(context);
  if (shared || stable) tools.push(explainTool);
  if (shared?.read || stable) tools.push(buildReadTool(maxReads(context)));
  // Only the short form: the writing rules go with the second request that
  // writes the code (see the draft_algorithm handling below).
  if (custom) tools.push(buildAlgorithmSpecTool(edgeTableNames));
  if (
    context.resultsShared &&
    (shared?.unverified ||
      context.earlierResults?.some((result) => result.unverified))
  ) {
    situational.push(CUSTOM_RESULT_GUIDANCE);
  }
  if (
    shared?.outdated ||
    (context.resultsShared &&
      context.earlierResults?.some((result) => result.outdated)) ||
    (requestable && offeredResults(context).some((result) => result.outdated))
  ) {
    situational.push(OUTDATED_RESULT_GUIDANCE);
  }
  if (requestable || stable) tools.push(requestResultTool);
  tools.push(buildPlanTool(withQueries));
  tools.push(replyTool);
  // Plan mode: the same rules (they say what each step can be), but the
  // only answers are a plan or a question back.
  const planMode = context.planMode === true;
  if (planMode) situational.push(PLAN_MODE_RULES);
  const offered = planMode
    ? [buildPlanTool(withQueries, true), replyTool]
    : tools;

  const facts = {
    persistent: context.persistent,
    directed: context.graph.directed,
    weighted: hasEdgeWeights(context.graph),
    queriesAvailable: withQueries,
    resultsShared: context.resultsShared === true,
  };
  // Real key values make the schema and the examples concrete, but they
  // are stored data: only with the user's permission.
  const keys = sampleKeys(context);
  return {
    system: [
      rules.join("\n\n").trim(),
      contextBlock(
        facts,
        withQueries
          ? describeGraphSchema(context.graph, keys, sampleValues(context))
          : null,
        withQueries ? systemExamples(context) : null
      ),
      ...(stable && situational.length
        ? [situational.join("\n\n").trim()]
        : []),
    ],
    tools: offered,
    // Earlier turns as messages of their own, before the question: they
    // only grow at the end, so the provider can cache them as well.
    messages: [
      ...historyMessages(context.history ?? [], context.historyOmitted ?? 0),
      {
        role: "user",
        content: questionMessage(question, messageContext(context, question)),
      },
    ],
    ...(planMode ? { toolChoice: "required" as const } : {}),
  };
}

const record = (input: unknown): Record<string, unknown> =>
  typeof input === "object" && input !== null
    ? (input as Record<string, unknown>)
    : {};

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

function readDraft(call: AiToolCall) {
  const input = record(call.input);
  return {
    query: typeof input.query === "string" ? input.query : "",
    explanation: text(input.explanation),
    reason: text(input[REASON_KEY]),
  };
}

async function call(
  chat: ChatFn,
  request: ChatRequest,
  trace: AssistTrace,
  onStage: (stage: AssistStage) => void,
  stage: AssistStage
) {
  onStage(stage);
  const reply = await chat(request);
  trace.calls.push(reply.meta);
  if (reply.reasoning?.trim()) trace.reasoning.push(reply.reasoning.trim());
  if (wasCutOff(reply)) {
    trace.violations.push("truncated");
    trace.steps.push({
      kind: "model",
      status: "warn",
      text: "The model's answer was cut off at its output limit",
    });
  }
  if (reply.meta.toolCallCount > 1)
    trace.violations.push("multiple-tool-calls");
  trace.steps.push({
    kind: "model",
    status: reply.toolCall ? "ok" : "warn",
    text: reply.toolCall
      ? `Model chose ${reply.toolCall.name}`
      : "Model answered in plain text instead of a tool call",
  });
  return reply;
}

/** The provider stopped the answer at its output limit. */
export const wasCutOff = (reply: { meta: AiCallMeta }) =>
  reply.meta.stopReason === "max_tokens" || reply.meta.stopReason === "length";

const CUT_OFF_MESSAGE =
  "The model's answer was cut off before it finished (its output limit). Try again, or ask a narrower question.";

const ALGORITHM_STAGE: Record<string, string> = {
  "no-draft": "No algorithm",
  manifest: "Description rejected",
  check: "Code rejected before compiling",
  compile: "Did not compile",
  module: "Compiled module rejected",
  "sample-run": "Failed on the sample graph",
  "sample-output": "Doubtful result on the sample graph",
  "size-run": "Failed on a generated graph the size of yours",
};

/** Repairs allowed when the local check, not Kuzu, found the problem. */
export const MAX_LOCAL_REPAIRS = 2;

/**
 * Added to the problem when a repair returns the rejected draft unchanged.
 * Small models (qwen3.5 4B/9B, 2026-11-22) kept sending back the same
 * broken UNION through every repair round.
 */
const UNCHANGED_REPAIR =
  "The previous draft is exactly the query that was already rejected for this problem. Do not send it again: rewrite the part the problem names, following the fix it gives.";

/** A draft as the model wrote it, without a surrounding ``` fence. */
const stripCodeFence = (text: string) =>
  (/^\s*```[a-zA-Z]*\s*\n([\s\S]*?)\n?```\s*$/.exec(text)?.[1] ?? text).trim();

/** Added to the rules when algorithms are offered as one tool. */
export const SINGLE_TOOL_NOTE =
  "Algorithms are offered as one tool, `run_algorithm`. Wherever these rules mention a `run_*` tool, call `run_algorithm` with that algorithm's id from its catalog in `algorithm`, your `reason`, and its parameters in `parameters`.";

/** "entries 11-20 of centralities", "Zig, Jet", for the process view. */
export function describeRead(request: ReadRequest): string {
  const parts: string[] = [];
  if (request.nodes?.length) parts.push(request.nodes.slice(0, 5).join(", "));
  if (request.from !== undefined || request.to !== undefined) {
    parts.push(`entries ${request.from ?? 1}-${request.to ?? "…"}`);
  }
  const what = parts.length ? parts.join(" and ") : "the first entries";
  return request.part ? `${what} of ${request.part}` : what;
}

/** What the model did in one turn, in a line, for the next turn's history. */
export function summarizeOutcome(outcome: AssistOutcome): string {
  switch (outcome.kind) {
    case "algorithm": {
      const args = JSON.stringify(outcome.proposal.arguments);
      return `proposed ${outcome.proposal.algorithm.id} with ${args === "{}" ? "no parameters" : args}`;
    }
    case "cypher":
      return `drafted the query: ${outcome.query}${outcome.warning ? " (Kuzu rejected it)" : ""}`;
    case "message":
      return outcome.options.length
        ? `asked (${outcome.replyKind}): ${outcome.text} Options: ${outcome.options.join(" | ")}`
        : `replied (${outcome.replyKind}): ${outcome.text}`;
    case "explanation":
      return `explained the result of ${outcome.about}: ${outcome.summary}`;
    case "custom-algorithm":
      return `wrote a custom algorithm "${outcome.draft.manifest.name}" (${outcome.draft.manifest.output}): ${outcome.draft.explanation}`;
    case "plan":
      return `proposed a plan: ${outcome.steps.map((s, i) => `${i + 1}. ${s.request}`).join(" ")}`;
    case "result-request":
      return `asked the user to send ${outcome.label}`;
    case "error":
      return `failed: ${outcome.message}`;
  }
}

/**
 * The relationship tables a custom algorithm runs on, from the spec. With
 * fewer than two tables there is nothing to choose: the whole graph (an
 * empty list). Names the graph lacks are dropped with a note when others
 * remain; with none left, `problem` says what to ask for.
 */
export function edgeTablesFor(
  spec: AlgorithmSpec,
  graph: GraphSchemaSource
): { tables: string[]; problem: string | null } {
  const names = graph.edgeTables.map((t) => t.tableName);
  if (names.length < 2) return { tables: [], problem: null };
  const { tables, unknown } = matchEdgeTables(spec.edgeTables ?? [], names);
  // A name that matches no table is a failed choice even next to valid
  // ones: dropping it quietly would compute on fewer edges than meant.
  if (tables.length && !unknown.length) return { tables, problem: null };
  return {
    tables: [],
    problem: unknown.length
      ? `The custom algorithm names relationship tables this graph does not have (${unknown.join(", ")}); asked the model again`
      : "The custom algorithm does not say which relationship tables it runs on; asked the model again",
  };
}

const tablesOption = (tables: readonly string[]) =>
  `Use only the ${tables.join(" and ")} relationships`;
const allTablesOption = (tables: readonly string[]) =>
  `Use all relationships (${tables.join(", ")})`;

/**
 * Which relationship tables to use, asked of the user before any code is
 * written: when the model could not say, or when its choice differs from
 * the tables the question names. `suggested` (the model's choice) comes
 * first. Each option is read back exactly by `pickedEdgeTables`.
 */
export function edgeTablesQuestion(
  graph: GraphSchemaSource,
  suggested: readonly string[] = []
): {
  kind: "message";
  replyKind: "clarify";
  text: string;
  options: string[];
  needs: "choice";
} {
  const names = graph.edgeTables.map((t) => t.tableName);
  const all = allTablesOption(names);
  const options = [
    ...(suggested.length && suggested.length < names.length
      ? [tablesOption(suggested)]
      : []),
    ...names.map((name) => tablesOption([name])),
  ].filter((option, i, list) => list.indexOf(option) === i);
  return {
    kind: "message",
    replyKind: "clarify",
    text: `Which relationships should the custom algorithm follow? This graph has ${names.join(", ")}. Pick one below, or name the ones to use.`,
    options: [...options.slice(0, MAX_REPLY_OPTIONS - 1), all],
    needs: "choice",
  };
}

/**
 * The tables of an option from `edgeTablesQuestion`, when the question is
 * exactly one (a click on it); null for anything else. Free text is never
 * read for table names: "use ROUTE, not SERVES" names both.
 */
export function pickedEdgeTables(
  question: string,
  graph: GraphSchemaSource
): string[] | null {
  const names = graph.edgeTables.map((t) => t.tableName);
  if (names.length < 2) return null;
  const text = question.trim();
  if (text === allTablesOption(names)) return names;
  const only = /^Use only the (.+) relationships$/.exec(text);
  if (!only) return null;
  const wanted = only[1].split(" and ");
  const { tables, unknown } = matchEdgeTables(wanted, names);
  return tables.length && !unknown.length ? tables : null;
}

/** Relationship tables the question mentions as whole words, in schema order. */
export function edgeTablesNamedIn(
  question: string,
  graph: GraphSchemaSource
): string[] {
  const words = new Set(question.toLowerCase().match(/[\p{L}\p{N}_]+/gu));
  return graph.edgeTables
    .map((t) => t.tableName)
    .filter((name) => words.has(name.toLowerCase()));
}

const sameTables = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((t) => b.includes(t));

const edgeTablesTask = (graph: GraphSchemaSource) =>
  `draft_algorithm needs ${EDGE_TABLES_KEY}: the relationship tables whose edges the computation follows, from ${graph.edgeTables.map((t) => t.tableName).join(", ")}. The algorithm sees only those edges and the nodes of their tables. Call draft_algorithm again with the same name, output, task and reason, and with ${EDGE_TABLES_KEY}.`;

/**
 * What the code writer is told about the graph the algorithm will run on:
 * the chosen tables' part when there is a choice, else the whole graph.
 */
export function customGraphFacts(
  graph: AssistContext["graph"],
  edgeTables: readonly string[]
): GraphFacts {
  const chosen = graph.edgeTables.filter((t) =>
    edgeTables.includes(t.tableName)
  );
  if (!chosen.length) {
    return {
      directed: graph.directed,
      weighted: hasEdgeWeights(graph),
      nodeCount: graph.nodes.length,
      ...(graph.edges ? { edgeCount: graph.edges.length } : {}),
    };
  }
  const nodeTables = new Set(
    chosen.flatMap((t) => [t.sourceTableName, t.targetTableName])
  );
  const names = new Set(chosen.map((t) => t.tableName));
  return {
    directed: graph.directed,
    weighted: hasEdgeWeights({ edgeTables: chosen }),
    nodeCount: graph.nodes.filter((n) => nodeTables.has(n.tableName)).length,
    ...(graph.edges
      ? { edgeCount: graph.edges.filter((e) => names.has(e.tableName)).length }
      : {}),
    edgeTables: chosen.map((t) => ({
      name: t.tableName,
      from: t.sourceTableName,
      to: t.targetTableName,
    })),
  };
}

/**
 * Writes the code for a spec in its own requests (with the full writing
 * rules), compiles it and checks it on the sample graphs. `repairOf` starts
 * from a draft that failed instead of from nothing.
 */
async function writeCustomAlgorithm<T extends AlgorithmLike>(
  question: string,
  spec: AlgorithmSpec,
  edgeTables: readonly string[],
  context: AssistContext<T>,
  deps: Omit<GenerateDeps, "chat">,
  chat: ChatFn,
  trace: AssistTrace,
  onStage: (stage: AssistStage) => void,
  repairOf?: { draft: AlgorithmDraft; problems: string[] }
): Promise<AssistOutcome<T>> {
  let generationCalls = 0;
  const generated = await generateAlgorithm(
    question,
    customGraphFacts(context.graph, edgeTables),
    {
      ...deps,
      // These calls belong to this request: count and show them.
      chat: (request) =>
        call(
          chat,
          request,
          trace,
          onStage,
          generationCalls++ === 0 && !repairOf ? "writing" : "fixing"
        ),
    },
    {
      signal: context.signal,
      spec,
      ...(repairOf ? { repairOf } : {}),
      context: [
        conversationSection(context.history ?? [], context.historyOmitted),
        focusSection(context.focus),
        specSection(spec),
      ]
        .filter((part): part is string => part !== null)
        .join("\n\n"),
    }
  );
  for (const attempt of generated.trace.attempts) {
    trace.steps.push(
      attempt.stage === "ok"
        ? {
            kind: "check",
            status: "ok",
            text: "Compiled, and ran on a 6-node sample graph without errors",
          }
        : {
            kind: "check",
            status: "fail",
            text: `${ALGORITHM_STAGE[attempt.stage]}: ${attempt.problems.slice(0, 3).join(" · ")}`,
          }
    );
  }
  for (const fix of generated.trace.fixes ?? []) {
    trace.steps.push({
      kind: "check",
      status: "ok",
      text: `Fixed without asking: ${fix}`,
    });
  }
  if (generated.trace.doubtKept) {
    trace.steps.push({
      kind: "check",
      status: "warn",
      text: `The sample output looked doubtful and the model sent the same code again, saying it is right: ${generated.trace.doubtKept.slice(0, 200)}`,
    });
  }
  trace.repairs += Math.max(0, generated.trace.attempts.length - 1);
  if (!generated.ok) {
    return {
      kind: "error",
      message: `AI assist could not write a working algorithm. Last problem: ${generated.problems[0] ?? "no draft"}`,
    };
  }
  const reason = spec.reason || generated.draft.reason || "";
  const written: AlgorithmDraft = spec.task
    ? { ...generated.draft, task: spec.task }
    : generated.draft;
  const draft: AlgorithmDraft = edgeTables.length
    ? {
        ...written,
        manifest: { ...written.manifest, edgeTables: [...edgeTables] },
      }
    : written;
  return {
    kind: "custom-algorithm",
    draft,
    wasm: generated.wasm,
    reason,
  };
}

/**
 * A custom algorithm that failed on the user's graph, rewritten from its
 * code and the error. The model is not asked what to do: the task (the
 * original spec's), the output and the tables stay those of the draft.
 */
async function repairCustomAlgorithm<T extends AlgorithmLike>(
  question: string,
  repair: CustomRepair,
  context: AssistContext<T>,
  chat: ChatFn,
  trace: AssistTrace,
  onStage: (stage: AssistStage) => void
): Promise<AssistOutcome<T>> {
  const deps = customAlgorithmDeps(context);
  if (!deps) {
    trace.violations.push("custom-algorithm-unavailable");
    return {
      kind: "error",
      message: "Custom algorithms are not available here.",
    };
  }
  const { draft } = repair;
  const edgeTables = draft.manifest.edgeTables ?? [];
  trace.steps.push({
    kind: "check",
    status: "fail",
    text: `Failed on your graph: ${repair.problem}`,
  });
  return writeCustomAlgorithm(
    repair.question || question,
    {
      name: draft.manifest.name,
      output: draft.manifest.output,
      // The original task, not the one-line description: that drops the
      // direction, edge cases and tie-breaks the task spelled out.
      task: draft.task || draft.manifest.description,
      reason: repair.reason,
      edgeTables,
    },
    edgeTables,
    context,
    deps,
    chat,
    trace,
    onStage,
    {
      draft,
      problems: [
        `When the user ran it on their graph, it failed: ${repair.problem}. The sample graphs are small; the code must also work on a graph of the size in <graph>.`,
      ],
    }
  );
}

/**
 * Ask the model for one action and check it locally before anything reaches
 * the UI. A drafted query goes through the local checks and is then planned
 * by Kuzu without running it. A problem the local checks find goes back to
 * the model for up to `MAX_LOCAL_REPAIRS` corrections, one Kuzu rejects for
 * one; a draft that still fails is handed over together with the problem
 * rather than hidden. A drafted algorithm is compiled and test-run on a
 * sample graph, with up to `MAX_ALGORITHM_REPAIRS` corrections.
 *
 * `trace` is filled in even when this throws, so a failed request can still
 * be recorded with the calls it made.
 */
/**
 * The context with the conversation fitted into the model's window: the
 * request is built once without earlier turns to see what the rest takes,
 * and the turns get what is left (less a reserve for the answer). Records
 * what the request takes, by part, in `trace.context`.
 */
export function fitContext<T extends AlgorithmLike>(
  question: string,
  context: AssistContext<T>,
  trace: AssistTrace
): AssistContext<T> {
  const window = context.contextWindow;
  const perToken = context.charsPerToken ?? DEFAULT_CHARS_PER_TOKEN;
  const bare = buildRequest(question, {
    ...context,
    history: [],
    historyOmitted: 0,
  });
  const fixed = requestChars(bare);
  const budget = window
    ? Math.floor((window.tokens - answerReserve(window.tokens)) * perToken) -
      fixed
    : null;
  const fitted = fitHistory(context.history ?? [], budget);
  const fittedContext = {
    ...context,
    history: fitted.turns,
    historyOmitted: fitted.omitted,
  };
  const request = buildRequest(question, fittedContext);
  const tokens = (chars: number) => estimateTokens(chars, perToken);
  const conversation = request.messages
    .slice(0, -1)
    .reduce((total, message) => total + message.content.length, 0);
  const rules =
    (request.system[0]?.length ?? 0) + JSON.stringify(request.tools).length;
  const workspace = request.system
    .slice(1)
    .reduce((total, block) => total + block.length, 0);
  const total = requestChars(request);
  trace.context = {
    window: window?.tokens ?? 0,
    windowSource: window?.source ?? "assumed",
    charsPerToken: perToken,
    calibrated: typeof context.charsPerToken === "number",
    total: tokens(total),
    parts: {
      rules: tokens(rules),
      workspace: tokens(workspace),
      conversation: tokens(conversation),
      question: tokens(Math.max(0, total - rules - workspace - conversation)),
    },
    turns: { full: fitted.full, brief: fitted.brief, omitted: fitted.omitted },
  };
  return fittedContext;
}

/**
 * An earlier turn in full, for the earlier turns: the whole query, every
 * parameter, the plan's steps, the reply with its options, the findings.
 * `summarizeOutcome` is the one-line form used when space runs short.
 */
export function describeOutcome(outcome: AssistOutcome): string {
  switch (outcome.kind) {
    case "algorithm": {
      const { algorithm, arguments: args, notes } = outcome.proposal;
      return [
        `proposed the built-in algorithm ${algorithm.title} (${algorithm.id}) with ${Object.keys(args).length ? JSON.stringify(args) : "no parameters"}.`,
        outcome.reason ? `Reason: ${outcome.reason}` : null,
        notes.length ? `Notes: ${notes.join(" ")}` : null,
      ]
        .filter(Boolean)
        .join("\n");
    }
    case "cypher":
      return [
        `drafted the query${outcome.warning ? " (Kuzu rejected it)" : ""}:`,
        outcome.query.trim(),
        outcome.explanation ? `Returns: ${outcome.explanation}` : null,
        outcome.reason ? `Reason: ${outcome.reason}` : null,
      ]
        .filter(Boolean)
        .join("\n");
    case "explanation":
      return [
        `explained the result of ${outcome.about}: ${outcome.summary}`,
        ...outcome.findings.map((f) => `- ${f}`),
        outcome.nextSteps.length
          ? `Suggested next: ${outcome.nextSteps.map((s) => s.question).join(" | ")}`
          : null,
      ]
        .filter(Boolean)
        .join("\n");
    case "custom-algorithm": {
      const { manifest, code, explanation } = outcome.draft;
      return [
        `wrote a custom algorithm "${manifest.name}" (${manifest.output}${manifest.edgeTables?.length ? `, on ${manifest.edgeTables.join(", ")}` : ""}): ${explanation}`,
        manifest.params.length
          ? `Parameters: ${manifest.params.map((p) => p.key).join(", ")}`
          : null,
        outcome.reason ? `Reason: ${outcome.reason}` : null,
        `Code:\n${code.length > MAX_CODE_IN_HISTORY ? `${code.slice(0, MAX_CODE_IN_HISTORY)}\n… (cut)` : code}`,
      ]
        .filter(Boolean)
        .join("\n");
    }
    case "plan":
      return [
        "proposed a plan:",
        ...outcome.steps.map((s, i) => `${i + 1}. (${s.kind}) ${s.request}`),
        outcome.reason ? `Reason: ${outcome.reason}` : null,
      ]
        .filter(Boolean)
        .join("\n");
    default:
      return summarizeOutcome(outcome);
  }
}

/** A custom algorithm's code in the earlier turns is cut after this. */
const MAX_CODE_IN_HISTORY = 6000;

export async function runAssist<T extends AlgorithmLike>(
  question: string,
  context: AssistContext<T>,
  chat: ChatFn,
  explain: ExplainFn,
  trace: AssistTrace = newTrace(),
  onStage: (stage: AssistStage) => void = () => undefined
): Promise<AssistOutcome<T>> {
  context = fitContext(question, context, trace);
  if (context.customRepair) {
    return repairCustomAlgorithm(
      question,
      context.customRepair,
      context,
      chat,
      trace,
      onStage
    );
  }
  const request = buildRequest(question, context);
  let reply = await call(chat, request, trace, onStage, "model");

  // The card in <latest_result> is small; the model reads what it needs.
  const reader = sharedResult(context)?.read;
  let messages = request.messages;
  let reads = 0;
  while (reply.toolCall?.name === READ_TOOL_NAME) {
    if (!reader) {
      const request = requestInstead(context, trace);
      if (request) return request;
      trace.violations.push("read-without-result");
      return {
        kind: "error",
        message: "The model tried to read a result it was not given.",
      };
    }
    if (reads >= maxReads(context)) {
      trace.violations.push("too-many-reads");
      return {
        kind: "error",
        message:
          "The model kept reading the result instead of answering. Try a narrower question.",
      };
    }
    reads++;
    const wanted = readReadRequest(reply.toolCall.input);
    const answer = reader(wanted);
    trace.readChars += answer.length;
    trace.steps.push({
      kind: "read",
      status: "ok",
      text: `Read ${describeRead(wanted)} from the shared result (${answer.length} characters)`,
    });
    messages = [
      ...messages,
      { role: "assistant", content: readCallMessage(wanted) },
      {
        role: "user",
        content: readResultMessage(
          answer,
          maxReads(context) - reads,
          isLean(context)
            ? meterOf(trace, {
                reads: {
                  left: maxReads(context) - reads,
                  of: maxReads(context),
                },
              })
            : undefined
        ),
      },
    ];
    reply = await call(chat, { ...request, messages }, trace, onStage, "model");
  }

  // One retry for an empty answer, or for a tool plan mode does not offer.
  const offTool =
    context.planMode === true &&
    reply.toolCall !== null &&
    reply.toolCall.name !== PLAN_TOOL_NAME &&
    reply.toolCall.name !== REPLY_TOOL_NAME;
  if (
    !wasCutOff(reply) &&
    (offTool || (!reply.toolCall && !reply.text?.trim()))
  ) {
    trace.steps.push({
      kind: "check",
      status: "warn",
      text: offTool
        ? "The model called a tool plan mode does not offer; asked again"
        : "The model gave an empty answer; asked again",
    });
    const again = await call(
      chat,
      {
        ...request,
        messages: [
          ...messages,
          ...(offTool && reply.toolCall
            ? [
                {
                  role: "assistant" as const,
                  content: toolCallMessage(
                    reply.toolCall.name,
                    reply.toolCall.input
                  ),
                },
              ]
            : []),
          {
            role: "user" as const,
            content: taskMessage(
              offTool
                ? "Plan mode is on: answer the <question> above with propose_plan (or reply_to_user), not with an action."
                : "Answer the <question> above with exactly one tool call."
            ),
          },
        ],
      },
      trace,
      onStage,
      "model"
    );
    if (again.toolCall || again.text?.trim()) reply = again;
  }

  // One second look when the chosen tool likely has a better fit; the model
  // may keep its choice. Plan mode only offers a plan or a question.
  const first = reply.toolCall;
  const note =
    first && !wasCutOff(reply) && !context.planMode
      ? routingCheck(
          first,
          question,
          { ...context, weighted: hasEdgeWeights(context.graph) },
          {
            draftAlgorithm: customAlgorithmDeps(context)
              ? DRAFT_ALGORITHM_TOOL
              : "",
            draftCypher: CYPHER_TOOL_NAME,
          }
        )
      : null;
  if (first && note) {
    trace.steps.push({ kind: "check", status: "warn", text: note.summary });
    const second = await call(
      chat,
      {
        ...request,
        messages: [
          ...messages,
          {
            role: "assistant",
            content: toolCallMessage(first.name, first.input),
          },
          { role: "user", content: routingCheckMessage(note.text) },
        ],
      },
      trace,
      onStage,
      "model"
    );
    // Keep the first answer when the second is unusable.
    if (
      second.toolCall &&
      !wasCutOff(second) &&
      second.toolCall.name !== READ_TOOL_NAME
    ) {
      reply = second;
    }
  }

  const toolCall = reply.toolCall;
  const cutOff = wasCutOff(reply);
  // A cut-off call's arguments are incomplete: never use them as they are.
  if (cutOff) {
    return { kind: "error", message: CUT_OFF_MESSAGE };
  }

  const plainText = (raw: string): AssistOutcome<T> => ({
    kind: "message",
    replyKind: "unformatted",
    text: raw,
    options: [],
    needs: null,
  });

  if (!toolCall) {
    if (!reply.text) {
      trace.violations.push("empty-reply");
      return { kind: "error", message: "The model returned an empty answer." };
    }
    trace.violations.push("plain-text");
    return plainText(reply.text);
  }

  if (toolCall.name === REPLY_TOOL_NAME) {
    const parsed = readReply(toolCall.input);
    if (parsed) {
      return {
        kind: "message",
        replyKind: parsed.kind,
        text: parsed.message,
        options: parsed.options,
        needs: parsed.needs,
      };
    }
    trace.violations.push("invalid-reply-arguments");
    return reply.text
      ? plainText(reply.text)
      : { kind: "error", message: "The model returned an empty answer." };
  }

  if (toolCall.name === REQUEST_RESULT_TOOL_NAME) {
    const { result, reason } = readResultRequest(toolCall.input);
    const offered = offeredResults(context);
    const chosen =
      offered.find((r) => r.index === result) ??
      // One result on offer: a wrong or missing number can only mean it.
      (offered.length === 1 ? offered[0] : undefined);
    if (!chosen) {
      trace.violations.push("invalid-result-request");
      return {
        kind: "error",
        message:
          offered.length === 0
            ? "The model asked for a result, but none can be requested here."
            : "The model asked for a result that is not in this conversation.",
      };
    }
    if (!reason) trace.violations.push("missing-reason");
    trace.steps.push({
      kind: "check",
      status: "ok",
      text: `Asked you to send ${chosen.label}; nothing was sent`,
    });
    return {
      kind: "result-request",
      result: chosen.index,
      label: chosen.label,
      reason,
    };
  }

  if (toolCall.name === DRAFT_ALGORITHM_TOOL) {
    const deps = customAlgorithmDeps(context);
    if (!deps) {
      trace.violations.push("custom-algorithm-unavailable");
      return {
        kind: "error",
        message: "Custom algorithms are not available here.",
      };
    }
    let spec = readAlgorithmSpec(toolCall.input);
    // A click on one of edgeTablesQuestion's options is the user's choice:
    // it decides, whatever the model named.
    const picked = pickedEdgeTables(question, context.graph);
    let tables = picked
      ? { tables: picked, problem: null }
      : edgeTablesFor(spec, context.graph);
    if (tables.problem) {
      // Without them the algorithm would treat every table's edges as one
      // kind: ask the model once, then the user. Never guess the scope.
      trace.steps.push({ kind: "check", status: "warn", text: tables.problem });
      const again = await call(
        chat,
        {
          ...request,
          messages: [
            ...messages,
            {
              role: "assistant",
              content: toolCallMessage(toolCall.name, toolCall.input),
            },
            {
              role: "user",
              content: taskMessage(edgeTablesTask(context.graph)),
            },
          ],
        },
        trace,
        onStage,
        "model"
      );
      if (again.toolCall?.name === DRAFT_ALGORITHM_TOOL && !wasCutOff(again)) {
        const retry = readAlgorithmSpec(again.toolCall.input);
        const next = edgeTablesFor(retry, context.graph);
        if (!next.problem) {
          spec = retry;
          tables = next;
        }
      }
      if (tables.problem) {
        trace.violations.push("missing-edge-tables");
        trace.steps.push({
          kind: "check",
          status: "warn",
          text: "The model did not say which relationship tables to use: asked you instead",
        });
        return edgeTablesQuestion(context.graph);
      }
    }
    // The question names tables and the model chose others: "use ROUTE,
    // not SERVES" and a wrong but valid choice look the same from here,
    // so the user confirms the scope before code is written.
    const named =
      picked || context.graph.edgeTables.length < 2
        ? []
        : edgeTablesNamedIn(question, context.graph);
    if (named.length && !sameTables(named, tables.tables)) {
      trace.steps.push({
        kind: "check",
        status: "warn",
        text: `The question names ${named.join(", ")}, the model chose ${tables.tables.join(", ")}: asked you which to use`,
      });
      return edgeTablesQuestion(context.graph, tables.tables);
    }
    if (!spec.reason) trace.violations.push("missing-reason");
    return writeCustomAlgorithm(
      question,
      spec,
      tables.tables,
      context,
      deps,
      chat,
      trace,
      onStage
    );
  }

  if (toolCall.name === PLAN_TOOL_NAME) {
    const read = readPlan(
      toolCall.input,
      context.planMode ? MAX_PLAN_MODE_STEPS : MAX_PLAN_STEPS
    );
    // A query step cannot be carried out without the query tool: drop it
    // here rather than let the user find out on clicking it.
    const plan =
      read && !queriesAvailable(context)
        ? {
            ...read,
            steps: read.steps.filter((step) => step.kind !== "query"),
          }
        : read;
    if (read && plan && plan.steps.length < read.steps.length) {
      trace.violations.push("plan-step-unavailable");
      trace.steps.push({
        kind: "check",
        status: "warn",
        text: `Removed ${read.steps.length - plan.steps.length} query step(s): this workspace has no query tool`,
      });
    }
    if (read && plan && plan.steps.length === 0) {
      return {
        kind: "error",
        message:
          "The plan needs queries, which are not available in an in-memory workspace.",
      };
    }
    if (!plan) {
      trace.violations.push("invalid-plan");
      return reply.text
        ? plainText(reply.text)
        : { kind: "error", message: "The model returned an empty plan." };
    }
    if (!plan.reason) trace.violations.push("missing-reason");
    if (plan.steps.length < 2 && !context.planMode) {
      // One step is just a request: still useful, but not what plans are for.
      trace.violations.push("single-step-plan");
    }
    trace.steps.push({
      kind: "check",
      status: "ok",
      text: context.planMode
        ? `Plan with ${plan.steps.length} step(s), waiting for your approval`
        : `Plan with ${plan.steps.length} steps; each runs only when you send it`,
    });
    return { kind: "plan", ...plan };
  }

  if (toolCall.name === EXPLAIN_TOOL_NAME) {
    const shared = sharedResult(context);
    if (!shared) {
      const request = requestInstead(context, trace);
      if (request) return request;
      trace.violations.push("explain-without-result");
      return {
        kind: "error",
        message: "The model tried to explain a result it was not given.",
      };
    }
    const explanation = readExplanation(toolCall.input);
    if (!explanation) {
      trace.violations.push("invalid-explanation");
      return reply.text
        ? plainText(reply.text)
        : {
            kind: "error",
            message: "The model returned an empty explanation.",
          };
    }
    trace.steps.push({
      kind: "check",
      status: "ok",
      text: `Explained from the shared result: ${shared.title}`,
    });
    const { movedFromSummary, ...parts } = explanation;
    if (movedFromSummary) {
      trace.violations.push("next-steps-in-summary");
      trace.steps.push({
        kind: "check",
        status: "warn",
        text: "The model wrote findings or next steps into the summary; they were moved to their own lists",
      });
    }
    return { kind: "explanation", ...parts, about: shared.title };
  }

  if (toolCall.name !== CYPHER_TOOL_NAME) {
    onStage("checking");
    const result = interpretAlgorithmCall(
      toolCall,
      context.algorithms,
      context.graph.nodes,
      {
        directed: context.graph.directed,
        weighted: hasEdgeWeights(context.graph),
      }
    );
    if (!result.ok) {
      trace.violations.push("unknown-tool");
      trace.steps.push({ kind: "check", status: "fail", text: result.message });
      return { kind: "error", message: result.message };
    }
    const reason = text(record(toolCall.input)[REASON_KEY]);
    if (!reason) trace.violations.push("missing-reason");
    for (const match of result.proposal.resolved) {
      trace.steps.push({
        kind: "nodes",
        status: "ok",
        text: `${match.input}: "${match.name}" → ${match.label}`,
      });
    }
    for (const note of [
      ...result.proposal.warnings,
      ...result.proposal.notes,
    ]) {
      trace.steps.push({ kind: "check", status: "warn", text: note });
    }
    return { kind: "algorithm", proposal: result.proposal, reason };
  }

  if (!queriesAvailable(context)) {
    trace.violations.push("query-tool-unavailable");
    return {
      kind: "error",
      message: "Queries are not available for this graph.",
    };
  }

  let draft = readDraft(toolCall);
  if (!draft.reason) trace.violations.push("missing-reason");
  // Drafts already rejected, to spot a repair that sends one back unchanged.
  const rejected = new Set<string>();
  for (;;) {
    if (!draft.explanation) trace.violations.push("missing-explanation");
    onStage("checking");
    const inspected = inspectCypherDraft(draft.query, {
      nodeTables: context.graph.nodeTables.map((t) => t.tableName),
      relTables: context.graph.edgeTables.map((t) => t.tableName),
      relPairs: context.graph.edgeTables.map((t) => ({
        name: t.tableName,
        from: t.sourceTableName,
        to: t.targetTableName,
      })),
      directed: context.graph.directed,
      properties: Object.fromEntries(
        // The primary key is a property too, though schemas may list it apart.
        [...context.graph.nodeTables, ...context.graph.edgeTables].map((t) => [
          t.tableName,
          [
            ...new Set(
              [t.primaryKey, ...Object.keys(t.properties)].filter(Boolean)
            ),
          ],
        ])
      ),
    });
    const result = (query: string, warning: string | null) => ({
      kind: "cypher" as const,
      query,
      explanation: draft.explanation,
      reason: draft.reason,
      warning,
    });

    // What is wrong with this draft, in words for a repair request.
    let problem: string;
    let failed: AssistOutcome<T>;
    // Problems the local check names precisely get a second repair; Kuzu's
    // own errors get one, since a second attempt rarely does better.
    let repairLimit = 1;
    if (!inspected.ok) {
      trace.steps.push({
        kind: "check",
        status: inspected.fixable ? "warn" : "fail",
        text: inspected.reason,
      });
      // Writes are refused outright; shape problems are sent back.
      if (!inspected.fixable) {
        return { kind: "error", message: inspected.reason };
      }
      problem = inspected.reason;
      repairLimit = MAX_LOCAL_REPAIRS;
      // Still handed over, like a draft Kuzu rejects: the user may fix it.
      failed =
        inspected.handOver && draft.query.trim()
          ? result(
              stripCodeFence(draft.query),
              `The draft still has a problem: ${inspected.reason}`
            )
          : { kind: "error", message: inspected.reason };
    } else {
      trace.steps.push({
        kind: "check",
        status: "ok",
        text: "The draft is a single read-only statement with bounded paths, using the graph's tables correctly",
      });
      const checked = await explain(inspected.query);
      const kuzuError = checked.ok
        ? ""
        : condenseKuzuError(checked.error, inspected.query);
      trace.explains.push(checked.ok);
      trace.steps.push(
        checked.ok
          ? {
              kind: "check",
              status: "ok",
              text: "Kuzu accepted the query plan (checked, not run)",
            }
          : {
              kind: "check",
              status: "warn",
              text: `Kuzu rejected the plan: ${kuzuError}`,
            }
      );
      if (checked.ok) return result(inspected.query, null);
      problem = `Kuzu rejected the query: ${kuzuError}`;
      failed = result(
        inspected.query,
        `Kuzu could not plan this draft: ${kuzuError}`
      );
    }

    const key = draft.query.replace(/\s+/g, " ").trim();
    if (rejected.has(key)) {
      trace.steps.push({
        kind: "repair",
        status: "warn",
        text: "The corrected draft repeats a rejected one unchanged",
      });
      problem = `${problem}\n\n${UNCHANGED_REPAIR}`;
    }
    rejected.add(key);

    if (trace.repairs >= repairLimit) return failed;

    trace.repairs++;
    trace.steps.push({
      kind: "repair",
      status: "ok",
      text: "Sent the problem back to the model for a corrected draft",
    });
    const retry = await call(
      chat,
      {
        ...repairBase(request, context),
        messages: [
          // The earlier turns stay; only the question message is replaced.
          ...request.messages.slice(0, -1),
          {
            role: "user",
            content: repairMessage(
              question,
              draft.query,
              problem,
              messageContext(context, question),
              isLean(context)
                ? meterOf(trace, { repairsLeft: repairLimit - trace.repairs })
                : undefined
            ),
          },
        ],
      },
      trace,
      onStage,
      "repairing"
    );
    if (wasCutOff(retry) || retry.toolCall?.name !== CYPHER_TOOL_NAME) {
      trace.violations.push("unexpected-repair-reply");
      return failed;
    }
    const next = readDraft(retry.toolCall);
    const change = describeScopeChange(draft.query, next.query);
    if (change) {
      trace.steps.push({ kind: "repair", status: "warn", text: change });
    }
    draft = { ...next, reason: next.reason || draft.reason };
  }
}

/** Quoted values in a query: node keys and other literals it filters on. */
export function quotedValues(query: string): Set<string> {
  const values = new Set<string>();
  for (const match of query.matchAll(
    /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g
  )) {
    values.add(match[1] ?? match[2]);
  }
  return values;
}

/**
 * A repair is meant to fix syntax, not to change what is asked. When the
 * corrected draft filters on different values than the first one (a model
 * that queried Grin and Jet, then only Grin), say so, because the user only
 * sees the final draft.
 */
export function describeScopeChange(
  before: string,
  after: string
): string | null {
  const first = quotedValues(before);
  const second = quotedValues(after);
  const dropped = [...first].filter((value) => !second.has(value));
  const added = [...second].filter((value) => !first.has(value));
  if (dropped.length === 0 && added.length === 0) return null;
  const list = (values: string[]) => values.map((v) => `'${v}'`).join(", ");
  const changes = [
    dropped.length ? `no longer uses ${list(dropped)}` : null,
    added.length ? `now uses ${list(added)}` : null,
  ].filter(Boolean);
  return `The corrected draft asks about something different from the first one: ${changes.join("; ")}`;
}
