import type {
  AiCallMeta,
  AiChatMessage,
  AiToolCall,
  AiToolDefinition,
} from "../../../shared/ai-protocol";

import { inspectCypherDraft } from "./cypher-guard";
import { condenseKuzuError } from "./kuzu-error";
import {
  buildQueryExamples,
  describeGraphSchema,
  hasEdgeWeights,
  sampleKeysOf,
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
  READ_TOOL_NAME,
  readReadRequest,
  readTool,
} from "./tools/read-tool";
import {
  readCallMessage,
  readResultMessage,
  contextBlock,
  questionMessage,
  repairMessage,
  type EarlierResult,
  type FocusNode,
  type HistoryTurn,
  type MessageContext,
} from "./prompt-format";
import type { NodeLike } from "./resolve-node";
import {
  buildAlgorithmTools,
  buildRunAlgorithmTool,
  type AlgorithmToolMode,
  REASON_KEY,
  type AlgorithmLike,
} from "./tools/algorithm-tools";
import { CYPHER_TOOL_NAME, cypherTool } from "./tools/cypher-tool";
import {
  PLAN_TOOL_NAME,
  planTool,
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
  readReply,
  REPLY_TOOL_NAME,
  replyTool,
  type ReplyKind,
  type ReplyNeeds,
} from "./tools/reply-tool";
import { interpretAlgorithmCall, type AlgorithmProposal } from "./validate";

export type AssistRules = { base: string; baseCompact: string; cypher: string };

export type AssistContext<T extends AlgorithmLike = AlgorithmLike> = {
  rules: AssistRules;
  algorithms: readonly T[];
  graph: GraphSchemaSource & { nodes: readonly NodeLike[] };
  /** Persistent workspaces have a query editor; in-memory ones do not. */
  persistent: boolean;
  /** Use the short rules, for small local models with little context. */
  compact: boolean;
  /** One tool per algorithm (default) or a single `run_algorithm`. */
  algorithmTools?: AlgorithmToolMode;
  /** Earlier turns of this conversation, oldest first. */
  history?: readonly HistoryTurn[];
  /** Whether the user allows results to be sent to this model. */
  resultsShared?: boolean;
  /** The result currently shown, already summarised. Sent only when shared. */
  result?: ResultSummary | null;
  /** Briefs of earlier results in this conversation. Sent only when shared. */
  earlierResults?: readonly EarlierResult[];
  /** Nodes the conversation is about; the caller drops result-derived ones when not shared. */
  focus?: readonly FocusNode[];
  /** How worked queries are offered; see `QueryExampleMode`. */
  queryExamples?: QueryExampleMode;
};

/**
 * "all": every example in the cached system block (the original layout).
 * "picked": two general examples in the system block, plus the examples for
 * this question's pattern in the user message (all of them when no pattern
 * matches). "both": all examples in the system block plus the picked ones.
 */
export type QueryExampleMode = "all" | "picked" | "both";

/** System-block examples kept in "picked" mode: neighbours and a ranking. */
const GENERAL_EXAMPLES = 2;

export type ChatRequest = {
  system: string[];
  tools: AiToolDefinition[];
  messages: AiChatMessage[];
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
  | "single-step-plan";

/** One thing the assistant did, for the "process" view. */
export type AssistStep = {
  kind: "model" | "nodes" | "check" | "repair" | "read";
  status: "ok" | "warn" | "fail";
  text: string;
};

/** Where a running request is, for the progress indicator. */
export type AssistStage = "model" | "checking" | "repairing";

/** What happened during one `runAssist`, filled in as it goes. */
export type AssistTrace = {
  calls: AiCallMeta[];
  violations: FormatViolation[];
  /** Repair requests sent after Kuzu rejected a draft. */
  repairs: number;
  /** EXPLAIN results, in order. */
  explains: boolean[];
  steps: AssistStep[];
  /** Reasoning text per call that returned any. */
  reasoning: string[];
};

export const newTrace = (): AssistTrace => ({
  calls: [],
  violations: [],
  repairs: 0,
  explains: [],
  steps: [],
  reasoning: [],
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
  | { kind: "error"; message: string };

const queriesAvailable = (context: AssistContext) => context.persistent;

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
    history: context.history,
    focus: context.focus,
    earlierResults: shared ? context.earlierResults : [],
    result: sharedResult(context),
    relevantExamples:
      question === undefined ? null : relevantExamples(question, context),
  };
}

const sampleKeys = (context: AssistContext) =>
  context.resultsShared === true
    ? sampleKeysOf(context.graph.nodes)
    : undefined;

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

/**
 * Everything sent to the model, laid out by prompt-format. Rules and tools
 * come first and are identical for every request in a workspace mode, so
 * providers can cache them; the second system block carries the workspace
 * facts and the schema, never stored values.
 */
export function buildRequest(
  question: string,
  context: AssistContext
): ChatRequest {
  const withQueries = queriesAvailable(context);
  const rules = [
    context.compact ? context.rules.baseCompact : context.rules.base,
  ];
  const single = context.algorithmTools === "single";
  const tools = single
    ? [buildRunAlgorithmTool(context.algorithms, context.compact)]
    : buildAlgorithmTools(context.algorithms, context.compact);
  if (single) rules.push(SINGLE_TOOL_NOTE);
  if (withQueries) {
    rules.push(context.rules.cypher);
    tools.push(cypherTool);
  }
  const shared = sharedResult(context);
  if (shared) tools.push(explainTool);
  if (shared?.read) tools.push(readTool);
  tools.push(planTool);
  tools.push(replyTool);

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
        withQueries ? describeGraphSchema(context.graph, keys) : null,
        withQueries ? systemExamples(context) : null
      ),
    ],
    tools,
    messages: [
      {
        role: "user",
        content: questionMessage(question, messageContext(context, question)),
      },
    ],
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

/** Repairs allowed when the local check, not Kuzu, found the problem. */
export const MAX_LOCAL_REPAIRS = 2;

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
    case "plan":
      return `proposed a plan: ${outcome.steps.map((s, i) => `${i + 1}. ${s.request}`).join(" ")}`;
    case "error":
      return `failed: ${outcome.message}`;
  }
}

/**
 * Ask the model for one action and check it locally before anything reaches
 * the UI. A drafted query is planned with EXPLAIN (never executed); if Kuzu
 * rejects it the model gets one chance to fix it, and a draft that still
 * fails is handed over together with the error rather than hidden.
 *
 * `trace` is filled in even when this throws, so a failed request can still
 * be recorded with the calls it made.
 */
export async function runAssist<T extends AlgorithmLike>(
  question: string,
  context: AssistContext<T>,
  chat: ChatFn,
  explain: ExplainFn,
  trace: AssistTrace = newTrace(),
  onStage: (stage: AssistStage) => void = () => undefined
): Promise<AssistOutcome<T>> {
  const request = buildRequest(question, context);
  let reply = await call(chat, request, trace, onStage, "model");

  // The card in <latest_result> is small; the model reads what it needs.
  const reader = sharedResult(context)?.read;
  let messages = request.messages;
  let reads = 0;
  while (reply.toolCall?.name === READ_TOOL_NAME) {
    if (!reader) {
      trace.violations.push("read-without-result");
      return {
        kind: "error",
        message: "The model tried to read a result it was not given.",
      };
    }
    if (reads >= MAX_READS) {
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
    trace.steps.push({
      kind: "read",
      status: "ok",
      text: `Read ${describeRead(wanted)} from the shared result (${answer.length} characters)`,
    });
    messages = [
      ...messages,
      { role: "assistant", content: readCallMessage(wanted) },
      { role: "user", content: readResultMessage(answer, MAX_READS - reads) },
    ];
    reply = await call(chat, { ...request, messages }, trace, onStage, "model");
  }

  const toolCall = reply.toolCall;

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

  if (toolCall.name === PLAN_TOOL_NAME) {
    const plan = readPlan(toolCall.input);
    if (!plan) {
      trace.violations.push("invalid-plan");
      return reply.text
        ? plainText(reply.text)
        : { kind: "error", message: "The model returned an empty plan." };
    }
    if (!plan.reason) trace.violations.push("missing-reason");
    if (plan.steps.length < 2) {
      // One step is just a request: still useful, but not what plans are for.
      trace.violations.push("single-step-plan");
    }
    trace.steps.push({
      kind: "check",
      status: "ok",
      text: `Plan with ${plan.steps.length} steps; each runs only when you send it`,
    });
    return { kind: "plan", ...plan };
  }

  if (toolCall.name === EXPLAIN_TOOL_NAME) {
    const shared = sharedResult(context);
    if (!shared) {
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
        : condenseKuzuError(checked.error, `EXPLAIN ${inspected.query}`);
      trace.explains.push(checked.ok);
      trace.steps.push(
        checked.ok
          ? {
              kind: "check",
              status: "ok",
              text: "Kuzu accepted the query plan (EXPLAIN, not run)",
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
        ...request,
        messages: [
          {
            role: "user",
            content: repairMessage(
              question,
              draft.query,
              problem,
              messageContext(context, question)
            ),
          },
        ],
      },
      trace,
      onStage,
      "repairing"
    );
    if (retry.toolCall?.name !== CYPHER_TOOL_NAME) {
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
