/**
 * From a question to a compiled algorithm: ask the model for a draft, check
 * the manifest and the code, compile, and test-run on a tiny built-in
 * sample graph (never the user's data, which is only touched when the user
 * runs it). Each problem goes back to the model with its line and column,
 * up to `MAX_ALGORITHM_REPAIRS` times.
 */
import type {
  AiCallMeta,
  AiChatMessage,
  AiToolCall,
  AiReasoning,
  AiToolChoice,
  AiToolDefinition,
} from "../../../shared/ai-protocol";

import { formatDiagnostics, type CompileResult } from "./compile";
import {
  encodeArgs,
  manifestProblems,
  normalizeParamKeys,
  OUTPUT_KINDS,
  type CustomManifest,
  type OutputKind,
} from "./contract";
import {
  DRAFT_ALGORITHM_TOOL,
  draftAlgorithmTool,
  readAlgorithmDraft,
  type AlgorithmDraft,
  type AlgorithmSpec,
} from "./draft-tool";
import { examplesFor } from "./examples";
import { integerMinMaxFix } from "./integer-min-max";
import type { CustomOutput, ExecuteResult } from "./execute";
import { buildCsrGraph, type CsrGraph } from "./graph-input";
import rulesTemplate from "./rules.md?raw";
import {
  reachablePathSample,
  sampleExpectation,
  sampleResultProblem,
} from "./sample-checks";
import { missingOutputCall, rewriteDraftBody, SCAFFOLD_API } from "./scaffold";

import { escapeSection } from "~/features/ai-assist/prompt-format";

/** Bump when rules.md changes in a way that could change behaviour; recorded with evaluations. */
export const ALGORITHM_RULES_VERSION = 23;

/**
 * The rules for writing an algorithm. With the output kind already decided
 * (by the spec or an earlier draft), only that kind's example is included;
 * otherwise one per kind (rules v8). The edge list and union-find in the
 * API came in v9; heaviest-first order with fixed tie-breaks in v10.
 * Neighbour lists in node order, smaller index on ties and the graph
 * limited to the question's tables in v11; no cross-check by independent
 * versions, and no `labels` meaning, in v12. Helper functions only at the
 * top level (a nested one crashed the compiler) in v13. Repairs see the
 * previous manifest, and every draft's sample output is checked, in v14.
 * Shadowed API names and sizes in types fixed without a repair round, API
 * range errors that name the call, more line hints, in v15. Repairs change
 * only what the problems name, code about 60 lines, two more doubt signals
 * and a run on a graph the size of the user's, in v16. Automatic helper
 * extraction and task-specific checks for paths and probabilities in v17.
 * abs<i32> named next to min<i32>/max<i32>, and integer Math.min, Math.max
 * and Math.abs fixed after a failed compile without a repair round, in v18.
 * neighbor()/weight() merged into node order on directed graphs (and the
 * edge-view rule and check updated to match), repairs
 * shown the decided output kind's example and the params' min/max, in v19.
 * Helper lifting resolves names by scope and lifts helpers declared in a
 * block, in v20. Safe multilayer helper lifting and a core-number sample
 * check with a matching prompt rule, in v21.
 * Everything written for one evaluation question removed in v22: the
 * fewest-hops path and spanning-forest examples (replaced by a widest path
 * and a count of cycle-closing edges), the core-number rule and check, and
 * the walker's "share of its time" in the probability check.
 * Pipeline fixes from the 20-question runs in v23 (rules text unchanged):
 * a syntax error reported instead of nested-function problems the brace
 * count invents, StaticArray method hints, top-level helpers given run's
 * variables, wider type inference for lifts, and a draft that never
 * writes its output rejected after the sample run.
 */
export function algorithmRules(output?: OutputKind): string {
  return rulesTemplate
    .replace("{{SCAFFOLD_API}}", SCAFFOLD_API)
    .replace("{{EXAMPLES}}", examplesFor(output));
}

export const ALGORITHM_RULES = algorithmRules();

const asOutputKind = (value: unknown): OutputKind | undefined =>
  OUTPUT_KINDS.includes(value as OutputKind)
    ? (value as OutputKind)
    : undefined;

export const MAX_ALGORITHM_REPAIRS = 2;

const CUT_OFF_PROBLEM =
  "Your previous answer was cut off at the output limit before the code ended. Write shorter code: fewer helper functions, no comments, and only what the question needs.";

export type GraphFacts = {
  directed: boolean;
  weighted: boolean;
  nodeCount: number;
  /** Left out of the prompt when not known. */
  edgeCount?: number;
  /**
   * The relationship tables the graph is made of, when it is a part of a
   * database with several: the algorithm sees only these.
   */
  edgeTables?: { name: string; from: string; to: string }[];
};

export type ChatRequest = {
  system: string[];
  tools: AiToolDefinition[];
  messages: AiChatMessage[];
  /** "required" when the answer must be a tool call; default "auto". */
  toolChoice?: AiToolChoice;
  /** "none" asks the model not to think first (see AiRequest). */
  reasoning?: AiReasoning;
};
export type ChatFn = (request: ChatRequest) => Promise<{
  toolCall: AiToolCall | null;
  text: string;
  meta: AiCallMeta;
}>;

export type GenerateDeps = {
  chat: ChatFn;
  compile: (
    manifest: CustomManifest,
    body: string,
    signal?: AbortSignal
  ) => Promise<CompileResult>;
  run: (
    wasm: Uint8Array,
    manifest: CustomManifest,
    graph: CsrGraph,
    args: number[],
    signal?: AbortSignal,
    /** The body, so an error in it can give its line. */
    body?: string
  ) => Promise<ExecuteResult>;
};

/** Thrown when the caller's signal stops generation between or during steps. */
export class GenerationCancelled extends Error {
  constructor() {
    super("Request cancelled");
    this.name = "GenerationCancelled";
  }
}

export type AttemptStage =
  | "no-draft"
  | "manifest"
  | "check"
  | "compile"
  | "module"
  | "sample-run"
  | "sample-output"
  | "size-run"
  | "ok";

export type GenerateTrace = {
  calls: AiCallMeta[];
  /** One entry per draft: where it stopped and why. */
  attempts: { stage: AttemptStage; problems: string[] }[];
  /**
   * The doubt about the sample output that the model answered by sending
   * the same code again: it says the output is right. Shown to the user.
   */
  doubtKept?: string;
  /** Mistakes fixed in the code without asking the model (rewriteBody). */
  fixes?: string[];
  /**
   * Per repaired draft: lines changed (added plus removed) against the
   * draft it repairs, and its length. A repair that rewrites everything
   * tends to bring new errors (2026-11-23 runs).
   */
  repairEdits?: { changed: number; lines: number }[];
};

export type GenerateOutcome =
  | { ok: true; draft: AlgorithmDraft; wasm: Uint8Array; trace: GenerateTrace }
  | {
      ok: false;
      draft: AlgorithmDraft | null;
      problems: string[];
      trace: GenerateTrace;
    };

/**
 * Six nodes, a cycle, a chord and a dangling node: enough to make an index
 * mistake or a division by a zero degree show up. Two edges share weight 2
 * (0-1 and 1-2), and which of them comes first changes greedy results, so
 * a tie broken the wrong way shows up too.
 */
const SAMPLE_SRC = [0, 1, 2, 3, 0, 2];
const SAMPLE_DST = [1, 2, 3, 0, 2, 4];
const SAMPLE_WEIGHT = [2, 2, 0.5, 1, 0.25, 1.5];

/**
 * Sample nodes for node parameters whose default is a name or a node the
 * sample lacks, in this order: distinct, and each reachable from node 0
 * (4 is two hops away), so a path from the first to the second has work
 * to do.
 */
const SAMPLE_NODE_ORDER = [0, 4, 3, 1, 2, 5];

/**
 * A graph the size of the user's (capped at SIZE_CHECK_MAX nodes), made up
 * from a fixed seed: a ring through every node plus random chords, so it is
 * connected and every node has edges. Code that passed the six-node sample
 * runs on it once, for time, memory and index errors only; its output is
 * not judged. A 4B max-flow draft ran out of memory on a 10-node graph
 * after passing the sample (2026-11-23).
 */
export function sizeGraph(facts: GraphFacts): CsrGraph | null {
  const n = Math.min(facts.nodeCount, SIZE_CHECK_MAX);
  if (n <= 8) return null;
  const m = Math.min(
    Math.max(
      n,
      Math.round(
        (facts.edgeCount ?? 3 * facts.nodeCount) * (n / facts.nodeCount)
      )
    ),
    n * 10
  );
  let seed = 0x2545f491;
  const next = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  const src: number[] = [];
  const dst: number[] = [];
  const weight: number[] = [];
  for (let v = 0; v < n && src.length < m; v++) {
    src.push(v);
    dst.push((v + 1) % n);
    weight.push(1 + Math.floor(next() * 9));
  }
  while (src.length < m) {
    const a = Math.floor(next() * n);
    const b = Math.floor(next() * n);
    if (a === b) continue;
    src.push(a);
    dst.push(b);
    weight.push(1 + Math.floor(next() * 9));
  }
  return buildCsrGraph({
    nodes: n,
    src: Int32Array.from(src),
    dst: Int32Array.from(dst),
    directed: facts.directed,
    ...(facts.weighted ? { weight: Float64Array.from(weight) } : {}),
  });
}

/** The size check stops at this many nodes: enough to show a blow-up. */
export const SIZE_CHECK_MAX = 300;

export function sampleGraph(directed: boolean, weighted: boolean): CsrGraph {
  return buildCsrGraph({
    nodes: 6,
    src: Int32Array.from(SAMPLE_SRC),
    dst: Int32Array.from(SAMPLE_DST),
    directed,
    ...(weighted ? { weight: Float64Array.from(SAMPLE_WEIGHT) } : {}),
  });
}

function describeEdges(
  src: readonly number[],
  dst: readonly number[],
  weight: readonly number[],
  directed: boolean,
  weighted: boolean
) {
  const arrow = directed ? "->" : "-";
  return src
    .map(
      (s, i) =>
        `${s}${arrow}${dst[i]}${weighted ? ` (weight ${weight[i]})` : ""}`
    )
    .join(", ");
}

/** The sample graph in words, for a problem about its output. */
export function describeSample(directed: boolean, weighted: boolean): string {
  return `nodes 0-5, edges ${describeEdges(SAMPLE_SRC, SAMPLE_DST, SAMPLE_WEIGHT, directed, weighted)}; node 5 has no edges`;
}

const round = (x: number) =>
  Number.isInteger(x) ? String(x) : String(Number(x.toPrecision(4)));

/**
 * Lines added plus lines removed between two versions of the code, by the
 * longest common subsequence of their trimmed lines.
 */
export function changedLines(before: string, after: string): number {
  const a = before.split("\n").map((line) => line.trim());
  const b = after.split("\n").map((line) => line.trim());
  let row = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const next = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      next[j] =
        a[i - 1] === b[j - 1] ? row[j - 1] + 1 : Math.max(row[j], next[j - 1]);
    }
    row = next;
  }
  const common = row[b.length];
  return a.length - common + (b.length - common);
}

/** At or above this size, a value on the six-node sample is a placeholder. */
const SENTINEL = 1e9;

/**
 * An output on the sample graph that runs but is most likely wrong: every
 * score the same (the sample has nodes of different degrees and an
 * isolated node), no node labelled, an empty list, a placeholder value
 * left in, or a computation that stopped at its starting nodes (one score,
 * at most two labels). None needs to know the task. A doubted draft goes
 * back for repair; it is handed over only when the model sends the same
 * code again, saying the output is right for this task.
 */
export function doubtfulOutput(
  output: CustomOutput,
  args: readonly number[],
  facts: Pick<GraphFacts, "directed" | "weighted">
): string | null {
  let finding: string | null = null;
  // A placeholder for "no value" or "infinity" left in the output: 1e30
  // where the task wanted -1, or values that ran away (1e9 hops on six
  // nodes). Two of the 18 wrong results handed over in the 2026-11-23 runs.
  const placeholder = (x: number) => Math.abs(x) >= SENTINEL;
  switch (output.kind) {
    case "node-scores": {
      const first = output.scores[0];
      const changed = [...output.scores].filter((x) => x !== 0).length;
      if (output.scores.every((x) => x === first)) {
        finding = `every node scored ${round(first)}. Check that setScore is called after the computation with each node's own result, and that the computation changes the values: a loop that never runs, or one that reads and writes the same array, leaves them all equal.`;
      } else if (output.scores.some(placeholder)) {
        finding = `some scores are ${round(Math.max(...[...output.scores].map(Math.abs)))} or more, which on six nodes is a placeholder ("infinity", "no value") left in the output or a value that ran away. Write the value the task gives for such nodes (often -1 or 0), and check that repeated updates stay bounded.`;
      } else if (changed <= 1) {
        finding =
          "only one node got a score other than 0, as if the computation stopped after its starting point. Check that every round reaches the neighbours of the nodes it updates, and that the result of each round is kept.";
      }
      break;
    }
    case "node-labels": {
      const labelled = [...output.labels].filter((l) => l !== -1).length;
      if (labelled === 0) {
        finding =
          "no node got a label (all are -1). Check that setLabel is called for every node the task labels.";
      } else if (labelled <= 2) {
        finding = `only ${labelled === 1 ? "one node" : "two nodes"} of six got a label, as if the computation stopped after its starting nodes. Check that each round reaches the neighbours of the nodes labelled so far and labels them, and that the loop runs until a round changes nothing.`;
      }
      break;
    }
    case "node-list":
      if (output.nodes.length === 0) {
        finding =
          "the list is empty. Check that addNode is called; an empty list is right only when there is nothing to list.";
      }
      break;
    case "value":
      if (placeholder(output.value)) {
        finding = `the value is ${round(output.value)}, which on six nodes is a placeholder ("infinity", "no value") or a value that ran away. Return the value the task gives when there is no answer, and check that repeated updates stay bounded.`;
      }
      break;
  }
  if (!finding) return null;
  const shown =
    output.kind === "node-scores"
      ? `scores [${[...output.scores].map(round).join(", ")}]`
      : output.kind === "node-labels"
        ? `labels [${[...output.labels].join(", ")}]`
        : null;
  return [
    `On the 6-node sample graph (${describeSample(facts.directed, facts.weighted)}), run with ${args.length ? `the defaults (${args.map(round).join(", ")})` : "no parameters"}, ${finding}`,
    shown ? `Your output: ${shown}.` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * What a run error on the sample graph most often means, when the error
 * alone does not say: a timeout there is a loop that never ends.
 */
export function runHint(error: string, nodes = 6): string {
  if (/ran longer than/.test(error)) {
    return nodes <= 8
      ? " On six nodes this means a loop that never ends: a while loop whose condition stays true (a flag set to true in every round, a counter that is never advanced), or a queue that keeps taking nodes already visited. Make each round use up something finite: mark nodes before queueing them, and stop when a round changes nothing."
      : ` On ${nodes} nodes this means too much work, or a loop that never ends: avoid trying every subset or every triple of nodes, keep the work near nodes times edges, and make each round use up something finite.`;
  }
  if (/out of memory|unrecoverable|Invalid length/.test(error)) {
    return " Memory is never freed while the code runs: create each array once, before the loops, and reset it with a loop instead of creating a new one per node or per round.";
  }
  return "";
}

/**
 * Default values as `run` takes them. A node default that names a node
 * index the graph has is kept ("3" as well as 3). Any other node default
 * (a name, or a node past the graph) takes the next unused node of
 * SAMPLE_NODE_ORDER, so two such parameters never become the same node.
 */
export function defaultArgs(
  manifest: CustomManifest,
  nodeCount: number
): { ok: true; args: number[] } | { ok: false; problem: string } {
  const values: Record<string, unknown> = {};
  const asIndex = (value: unknown): number | null => {
    const n =
      typeof value === "number"
        ? value
        : typeof value === "string" && /^\s*\d+\s*$/.test(value)
          ? Number(value)
          : NaN;
    return Number.isInteger(n) && n >= 0 && n < nodeCount ? n : null;
  };
  const used = new Set<number>();
  for (const p of manifest.params) {
    if (p.type === "node") {
      const index = asIndex(p.default);
      if (index !== null) used.add(index);
    }
  }
  for (const p of manifest.params) {
    if (p.default === undefined) {
      return {
        ok: false,
        problem: `Parameter "${p.key}" has no default: give every parameter one.`,
      };
    }
    if (p.type !== "node") {
      values[p.key] = p.default;
      continue;
    }
    let index = asIndex(p.default);
    if (index === null) {
      index = SAMPLE_NODE_ORDER.find((v) => v < nodeCount && !used.has(v)) ?? 0;
      used.add(index);
    }
    values[p.key] = index;
  }
  return encodeArgs(manifest.params, values, nodeCount);
}

const section = (tag: string, body: string) =>
  `<${tag}>\n${body.trim()}\n</${tag}>`;

/**
 * What the main AI assist request asked for (`draft_algorithm` in its short
 * form). Model text, so it is escaped like any outside text.
 */
export function specSection(spec: AlgorithmSpec) {
  return section(
    "algorithm_spec",
    escapeSection(
      [
        spec.name && `name: ${spec.name}`,
        spec.output && `output: ${spec.output}`,
        spec.task && `task: ${spec.task}`,
        spec.reason && `why custom: ${spec.reason}`,
      ]
        .filter(Boolean)
        .join("\n")
    )
  );
}

export function graphSection(facts: GraphFacts) {
  const tables = facts.edgeTables ?? [];
  const nodeTables = [...new Set(tables.flatMap((t) => [t.from, t.to]))];
  return section(
    "graph",
    [
      `direction: ${facts.directed ? "directed" : "undirected"}`,
      `edge_weights: ${facts.weighted ? "yes" : "no"}`,
      `nodes: ${facts.nodeCount}`,
      ...(facts.edgeCount === undefined ? [] : [`edges: ${facts.edgeCount}`]),
      ...(tables.length
        ? [
            `edge_tables: ${tables.map((t) => `${escapeSection(t.name)} (${escapeSection(t.from)} -> ${escapeSection(t.to)})`).join(", ")}`,
            `node_tables: ${nodeTables.map(escapeSection).join(", ")}`,
          ]
        : []),
    ].join("\n")
  );
}

/**
 * `context` is the conversation and focus as AI assist's main request had
 * them (already laid out), so a repair still knows what "it" refers to.
 * The question is escaped like every other outside text.
 */
export function questionMessage(
  question: string,
  facts: GraphFacts,
  context?: string
) {
  return [
    ...(context ? [context] : []),
    graphSection(facts),
    section("question", escapeSection(question)),
  ].join("\n\n");
}

export function repairMessage(
  question: string,
  facts: GraphFacts,
  draft: AlgorithmDraft,
  problems: readonly string[],
  context?: string
) {
  return [
    questionMessage(question, facts, context),
    section("previous_manifest", escapeSection(manifestText(draft.manifest))),
    section("previous_code", escapeSection(draft.code)),
    section("problems", escapeSection(problems.join("\n"))),
    section(
      "task",
      [
        "The previous draft was rejected for the problems above. Call draft_algorithm again with the complete corrected code and the same manifest (previous_manifest) unless the manifest itself was wrong.",
        "Change only the lines the problems name and what has to change with them; copy every other line of previous_code unchanged. Rewriting the rest brings new mistakes.",
        ...(problems.length > 1
          ? [
              "Fix the first problem first: the ones after it often follow from it.",
            ]
          : []),
      ].join(" ")
    ),
  ].join("\n\n");
}

/**
 * The manifest as the repair sees it, so a repair keeps the name, output
 * and parameters instead of guessing them again from the code.
 */
function manifestText(manifest: CustomManifest): string {
  const params = manifest.params.length
    ? manifest.params
        .map(
          (p) =>
            `${p.key} (${[
              p.type,
              p.label,
              p.default !== undefined && `default ${String(p.default)}`,
              p.min !== undefined && `min ${p.min}`,
              p.max !== undefined && `max ${p.max}`,
            ]
              .filter(Boolean)
              .join(", ")})`
        )
        .join("; ")
    : "none";
  return [
    `name: ${manifest.name}`,
    `description: ${manifest.description}`,
    `output: ${manifest.output}`,
    `params: ${params}`,
  ].join("\n");
}

/**
 * A retry after an answer that held no usable draft: the same question,
 * plus what was wrong with the answer, so the retry is not the identical
 * request sent again.
 */
export function noDraftMessage(
  question: string,
  facts: GraphFacts,
  problems: readonly string[],
  context?: string
) {
  return [
    questionMessage(question, facts, context),
    section("problems", escapeSection(problems.join("\n"))),
    section(
      "task",
      "The previous answer held no usable draft, for the problems above. Call draft_algorithm with the complete manifest and code."
    ),
  ].join("\n\n");
}

/**
 * Code a model wrote as text instead of calling draft_algorithm (servers
 * that cannot force a tool call). Used only for a parameterless `run`, the
 * one case where the spec gives the whole manifest; the code then goes
 * through the same checks as any draft.
 */
export function draftFromText(
  text: string,
  spec: AlgorithmSpec
): AlgorithmDraft | null {
  const blocks = [...text.matchAll(/```[a-zA-Z]*\s*\n([\s\S]*?)```/g)].map(
    (m) => m[1]
  );
  const code = blocks.find((block) => /\bfunction\s+run\s*\(\s*\)/.test(block));
  if (!code || !spec.output) return null;
  return {
    manifest: {
      name: spec.name || "Custom algorithm",
      description: spec.task,
      output: spec.output as CustomManifest["output"],
      params: [],
    },
    code,
    explanation: spec.task,
    ...(spec.reason ? { reason: spec.reason } : {}),
  };
}

export async function generateAlgorithm(
  question: string,
  facts: GraphFacts,
  deps: GenerateDeps,
  options: {
    repairs?: number;
    /** A draft already written (by AI assist's main call): check it first instead of asking. */
    firstDraft?: AlgorithmDraft;
    /** That draft was cut off at the output limit: go straight to a repair. */
    firstDraftCutOff?: boolean;
    /** Stops the loop, and the compile or sample run in progress. */
    signal?: AbortSignal;
    /** Conversation and focus sections for repair requests. */
    context?: string;
    /**
     * Start from a draft that failed later (on the user's graph): the first
     * request is its repair, with these problems.
     */
    repairOf?: { draft: AlgorithmDraft; problems: string[] };
    /**
     * What the main request asked for. Lets code written as plain text
     * instead of a tool call still be used, when it takes no parameters.
     */
    spec?: AlgorithmSpec;
  } = {}
): Promise<GenerateOutcome> {
  const { signal } = options;
  const stopIfCancelled = () => {
    if (signal?.aborted) throw new GenerationCancelled();
  };
  const trace: GenerateTrace = { calls: [], attempts: [] };
  const repairs = options.repairs ?? MAX_ALGORITHM_REPAIRS;
  let draft: AlgorithmDraft | null = options.repairOf?.draft ?? null;
  let problems: string[] = [...(options.repairOf?.problems ?? [])];
  const sample = sampleGraph(facts.directed, facts.weighted);
  const sized = sizeGraph(facts);
  // Every draft that runs is checked for a doubtful sample output, also in
  // the last round. A doubted draft is never handed over as it is: only
  // when the model sends the same code back (the rules ask it to when the
  // output is right for the task) does it count as answered.
  let doubtedCode: string | null = null;
  const finish = (current: {
    draft: AlgorithmDraft;
    wasm: Uint8Array;
  }): GenerateOutcome => {
    trace.attempts.push({ stage: "ok", problems: [] });
    return { ok: true, draft: current.draft, wasm: current.wasm, trace };
  };

  for (let attempt = 0; attempt <= repairs; attempt++) {
    stopIfCancelled();
    if (attempt === 0 && options.firstDraft) {
      draft = options.firstDraft;
      if (options.firstDraftCutOff) {
        problems = [CUT_OFF_PROBLEM];
        trace.attempts.push({ stage: "no-draft", problems });
        continue;
      }
    } else {
      // The code this request repairs, if it repairs one.
      const previousCode =
        attempt === 0 && !options.repairOf ? undefined : draft?.code;
      const content =
        attempt === 0 && !options.repairOf
          ? questionMessage(question, facts, options.context)
          : draft
            ? repairMessage(question, facts, draft, problems, options.context)
            : noDraftMessage(question, facts, problems, options.context);
      const reply = await deps.chat({
        system: [
          algorithmRules(
            // The decided kind first: a draft with the wrong kind is told
            // to change it, so its examples must be the decided kind's.
            asOutputKind(options.spec?.output) ??
              asOutputKind(draft?.manifest.output)
          ),
        ],
        tools: [draftAlgorithmTool],
        messages: [{ role: "user", content }],
        // The only acceptable answer is the draft.
        toolChoice: "required",
        // The task is already decided; thinking first only delays the code.
        // Qwen3.5 9B (2026-11-23) thought through every one of 18 attempts
        // without calling the tool; with thinking off it called it each time.
        reasoning: "none",
      });
      trace.calls.push(reply.meta);
      const cutOff =
        reply.meta.stopReason === "max_tokens" ||
        reply.meta.stopReason === "length";
      // Cut off: the code is incomplete whether or not the tool call got
      // through, and the fix is shorter code, not "call the tool".
      if (cutOff) {
        if (reply.toolCall?.name === DRAFT_ALGORITHM_TOOL) {
          draft = readAlgorithmDraft(reply.toolCall.input);
        }
        problems = [CUT_OFF_PROBLEM];
        trace.attempts.push({ stage: "no-draft", problems });
        continue;
      }
      const fromText =
        reply.toolCall === null && options.spec
          ? draftFromText(reply.text, options.spec)
          : null;
      if (fromText) {
        draft = fromText;
      } else if (reply.toolCall?.name !== DRAFT_ALGORITHM_TOOL) {
        problems = [
          reply.toolCall
            ? `Call draft_algorithm, not ${reply.toolCall.name}.`
            : "Answer by calling draft_algorithm, not with text.",
        ];
        trace.attempts.push({ stage: "no-draft", problems });
        continue;
      } else {
        draft = readAlgorithmDraft(reply.toolCall.input);
      }
      if (previousCode !== undefined) {
        trace.repairEdits = [
          ...(trace.repairEdits ?? []),
          {
            changed: changedLines(previousCode, draft.code),
            lines: draft.code.split("\n").length,
          },
        ];
      }
    }

    draft = { ...draft, manifest: normalizeParamKeys(draft.manifest) };
    const rewritten = await rewriteDraftBody(draft.code);
    stopIfCancelled();
    if (rewritten.fixes.length) {
      draft = { ...draft, code: rewritten.code };
      trace.fixes = [...(trace.fixes ?? []), ...rewritten.fixes];
    }
    if (rewritten.syntax) {
      problems = [rewritten.syntax];
      trace.attempts.push({ stage: "check", problems });
      continue;
    }
    problems = manifestProblems(draft.manifest);
    // The output kind was decided with the question; a draft may not
    // change it (a "value" draft for a per-node question would otherwise
    // be checked against its own wrong kind).
    const asked = asOutputKind(options.spec?.output);
    if (asked && draft.manifest.output !== asked) {
      problems.push(
        `output must be "${asked}", as decided for this question; the draft has "${draft.manifest.output}". Write code that produces ${asked}.`
      );
    }
    if (problems.length) {
      trace.attempts.push({ stage: "manifest", problems });
      continue;
    }
    const args = defaultArgs(draft.manifest, sample.nodeCount);
    if (!args.ok) {
      problems = [args.problem];
      trace.attempts.push({ stage: "manifest", problems });
      continue;
    }
    let compiled = await deps.compile(draft.manifest, draft.code, signal);
    stopIfCancelled();
    // One-word fixes the compiler points at, made without a repair round;
    // kept only when the draft then compiles or has fewer errors.
    for (let round = 0; !compiled.ok && round < 3; round++) {
      const fixed = integerMinMaxFix(draft.code, compiled.diagnostics);
      if (!fixed) break;
      const again = await deps.compile(draft.manifest, fixed.code, signal);
      stopIfCancelled();
      if (!again.ok && again.diagnostics.length >= compiled.diagnostics.length)
        break;
      draft = { ...draft, code: fixed.code };
      trace.fixes = [...(trace.fixes ?? []), ...fixed.fixes];
      compiled = again;
    }
    if (!compiled.ok) {
      problems = formatDiagnostics(compiled.diagnostics).split("\n");
      trace.attempts.push({ stage: compiled.stage, problems });
      continue;
    }
    const run = await deps.run(
      compiled.wasm,
      draft.manifest,
      sample,
      args.args,
      signal,
      draft.code
    );
    stopIfCancelled();
    if (!run.ok) {
      problems = [
        `On a 6-node sample graph: ${run.error}${runHint(run.error)}`,
      ];
      trace.attempts.push({ stage: "sample-run", problems });
      continue;
    }
    const silent = missingOutputCall(draft.manifest, draft.code);
    if (silent) {
      problems = [silent];
      trace.attempts.push({ stage: "sample-output", problems });
      continue;
    }
    const current = { draft, wasm: compiled.wasm };
    const task = options.spec?.task
      ? `${question}\n${options.spec.task}`
      : question;
    const expected = sampleExpectation(task, draft.manifest, args.args, sample);
    if (expected) {
      const problem = sampleResultProblem(expected, sample, run.output);
      if (problem) {
        problems = [
          `On the 6-node sample graph (${describeSample(facts.directed, facts.weighted)}): ${problem}`,
        ];
        trace.attempts.push({ stage: "sample-output", problems });
        continue;
      }
      const reachable = reachablePathSample(sample, expected, facts.weighted);
      if (reachable) {
        const pathRun = await deps.run(
          compiled.wasm,
          draft.manifest,
          reachable.graph,
          args.args,
          signal,
          draft.code
        );
        stopIfCancelled();
        const problem = pathRun.ok
          ? sampleResultProblem(expected, reachable.graph, pathRun.output)
          : pathRun.error + runHint(pathRun.error);
        if (problem) {
          problems = [
            `On the 6-node sample with a reachable path (${reachable.edges}): ${problem}`,
          ];
          trace.attempts.push({
            stage: pathRun.ok ? "sample-output" : "sample-run",
            problems,
          });
          continue;
        }
      }
    }
    const doubt = expected
      ? null
      : doubtfulOutput(run.output, args.args, facts);
    if (doubt && draft.code.trim() !== doubtedCode) {
      doubtedCode = draft.code.trim();
      problems = [doubt];
      trace.attempts.push({ stage: "sample-output", problems });
      continue;
    }
    if (doubt) trace.doubtKept = doubt;
    if (sized) {
      const big = await deps.run(
        compiled.wasm,
        draft.manifest,
        sized,
        args.args,
        signal,
        draft.code
      );
      stopIfCancelled();
      if (!big.ok) {
        problems = [
          `It runs on the 6-node sample, but on a generated graph the size of the user's (${sized.nodeCount} nodes, ${sized.edgeCount} edges): ${big.error}${runHint(big.error, sized.nodeCount)}`,
        ];
        trace.attempts.push({ stage: "size-run", problems });
        continue;
      }
    }
    return finish(current);
  }
  return { ok: false, draft, problems, trace };
}
