/**
 * `draft_algorithm`: the model's way to hand over an algorithm. The reply is
 * read into a manifest and a body, both untrusted: they go through the same
 * checks as anything else before compiling.
 */
import type { AiToolDefinition } from "../../../shared/ai-protocol";

import {
  MAX_PARAMS,
  OUTPUT_KINDS,
  PARAM_TYPES,
  type CustomManifest,
} from "./contract";

export const DRAFT_ALGORITHM_TOOL = "draft_algorithm";

export const draftAlgorithmTool: AiToolDefinition = {
  name: DRAFT_ALGORITHM_TOOL,
  description:
    "Write a small graph algorithm in AssemblyScript, compiled and run in the user's browser after they review it. Use only when no built-in algorithm and no plain query can answer the question: the computation carries state from step to step.",
  inputSchema: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: "A few words naming what it computes",
      },
      description: {
        type: "string",
        description: "One sentence on what it computes",
      },
      output: {
        type: "string",
        enum: [...OUTPUT_KINDS],
        description: "The kind of result",
      },
      params: {
        type: "array",
        maxItems: MAX_PARAMS,
        description: "Values the user may change, in the order run takes them",
        items: {
          type: "object",
          properties: {
            key: { type: "string", description: "Lower-case name used in run" },
            label: { type: "string" },
            type: { type: "string", enum: Object.keys(PARAM_TYPES) },
            default: { description: "Value used unless the user changes it" },
            min: { type: "number" },
            max: { type: "number" },
          },
          required: ["key", "label", "type", "default"],
        },
      },
      code: {
        type: "string",
        description: "AssemblyScript source defining function run(...): void",
      },
      explanation: {
        type: "string",
        description: "One or two sentences for the user on what the code does",
      },
      reason: {
        type: "string",
        description:
          "One sentence in English naming the closest built-in algorithm or query and what it lacks for this question",
      },
    },
    required: [
      "name",
      "description",
      "output",
      "params",
      "code",
      "explanation",
      "reason",
    ],
    additionalProperties: false,
  },
};

/**
 * The main AI assist request offers `draft_algorithm` in this short form:
 * the model says what to compute, not how. The code is written in a second
 * request that carries the full writing rules, so the main request stays
 * small (the writing rules cost routing accuracy when always sent).
 */
export const algorithmSpecTool: AiToolDefinition = {
  name: DRAFT_ALGORITHM_TOOL,
  description:
    "Ask for a small custom graph algorithm to be written for this question. Describe what it must compute; the code is written in a separate step and the user reviews it before it runs. When the user asks for code itself (write or implement an algorithm, give the code), use it even if a built-in or a query computes the answer. Otherwise a last resort: not for what a run_* algorithm computes (PageRank and other centralities, degree, communities, components, k-cores, BFS, DFS, shortest paths, similarity), and not for per-node counts, sums, degrees, hop distances or paths limited to 10 hops that one plain query computes. Use it for a variant no built-in offers or a computation none of them performs that carries state from step to step: rounds or spreading until stable, a fixed point, greedy one-at-a-time choices, optimisation (flow, matching, cliques, colouring), random walks or expected values, paths or reachability with no hop limit that no built-in computes. The algorithm sees the graph's nodes and edges and the edge weights, no other property.",
  inputSchema: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: "A few words naming what it computes",
      },
      output: {
        type: "string",
        enum: [...OUTPUT_KINDS],
        description:
          "node-scores: a number per node; node-labels: a group per node; node-list: an ordered list of nodes (a path); value: one number for the graph",
      },
      task: {
        type: "string",
        description:
          "The exact computation in one to three sentences: what to compute, which edges count (direction, weights), the values the user gave, how ties are broken when the question says, and the value for nodes it does not apply to",
      },
      reason: {
        type: "string",
        description:
          "One sentence in English naming the closest built-in algorithm or query and what it lacks for this question",
      },
    },
    required: ["name", "output", "task", "reason"],
    additionalProperties: false,
  },
};

export const EDGE_TABLES_KEY = "edge_tables";

/**
 * The short form for a graph with several relationship tables: the model
 * also names the tables the algorithm runs on. The algorithm sees no table
 * names, so the whole database would otherwise be one graph, with routes,
 * memberships and locations as the same kind of edge. With one table (or
 * none) there is nothing to choose and the short form is unchanged.
 */
export function buildAlgorithmSpecTool(
  edgeTables: readonly string[]
): AiToolDefinition {
  if (edgeTables.length < 2) return algorithmSpecTool;
  const schema = algorithmSpecTool.inputSchema as {
    properties: Record<string, unknown>;
    required: string[];
  };
  return {
    ...algorithmSpecTool,
    inputSchema: {
      ...schema,
      properties: {
        ...schema.properties,
        [EDGE_TABLES_KEY]: {
          type: "array",
          items: { type: "string", enum: [...edgeTables] },
          minItems: 1,
          description:
            "The relationship tables whose edges the computation follows. The algorithm runs on these edges and the nodes of their tables only; leave out the tables the question does not use.",
        },
      },
      required: [...schema.required, EDGE_TABLES_KEY],
    },
  };
}

/** What the main request asked to be written. */
export type AlgorithmSpec = {
  name: string;
  output: string;
  task: string;
  reason: string;
  /**
   * Table names as the model wrote them; matched to the schema by the
   * caller. Absent or empty: none named.
   */
  edgeTables?: string[];
};

/** A list of names, also when sent as one string ("ROUTE, SERVES"). */
function names(value: unknown): string[] {
  const raw = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  return [
    ...new Set(
      raw
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim())
        .filter(Boolean)
    ),
  ];
}

export function readAlgorithmSpec(input: unknown): AlgorithmSpec {
  const record =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>)
      : {};
  return {
    name: text(record.name),
    output: text(record.output),
    task: text(record.task),
    reason: text(record.reason),
    edgeTables: names(record[EDGE_TABLES_KEY]),
  };
}

/**
 * The spec's tables matched to the schema's (case does not matter), in
 * schema order. `unknown` lists the names that match none.
 */
export function matchEdgeTables(
  wanted: readonly string[],
  schema: readonly string[]
): { tables: string[]; unknown: string[] } {
  const lower = new Set(wanted.map((t) => t.toLowerCase()));
  const tables = schema.filter((t) => lower.has(t.toLowerCase()));
  const known = new Set(schema.map((t) => t.toLowerCase()));
  return {
    tables,
    unknown: wanted.filter((t) => !known.has(t.toLowerCase())),
  };
}

export type AlgorithmDraft = {
  manifest: CustomManifest;
  code: string;
  explanation: string;
  /** Why a custom algorithm, when the model gave one. */
  reason?: string;
  /**
   * The task it was written for (the routing spec's, with the direction,
   * edge cases and tie-breaks the one-line description leaves out), so a
   * repair on the user's graph works from the same task.
   */
  task?: string;
};

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

/** A code block the model wrapped in ``` fences, unwrapped. */
const unfence = (code: string) =>
  /^\s*```[a-zA-Z]*\s*\n([\s\S]*?)\n?```\s*$/.exec(code)?.[1] ?? code;

/** Numbers sent as strings ("0.85") are read as numbers; nothing else is guessed. */
function readDefault(type: unknown, value: unknown): unknown {
  if (type === "boolean") {
    if (value === "true") return true;
    if (value === "false") return false;
    return value;
  }
  if (
    (type === "number" || type === "integer") &&
    typeof value === "string" &&
    value.trim() &&
    !isNaN(Number(value))
  ) {
    return Number(value);
  }
  return value;
}

/** The tool call's input as a draft; problems with it are found by the checks after. */
export function readAlgorithmDraft(input: unknown): AlgorithmDraft {
  const record =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>)
      : {};
  const params = Array.isArray(record.params) ? record.params : [];
  return {
    manifest: {
      name: text(record.name),
      description: text(record.description),
      output: text(record.output) as CustomManifest["output"],
      params: params.map((raw) => {
        const p =
          typeof raw === "object" && raw !== null
            ? (raw as Record<string, unknown>)
            : {};
        const type = text(p.type) as CustomManifest["params"][number]["type"];
        return {
          key: text(p.key),
          label: text(p.label) || text(p.key),
          type,
          default: readDefault(type, p.default) as
            | number
            | boolean
            | string
            | undefined,
          ...(typeof p.min === "number" ? { min: p.min } : {}),
          ...(typeof p.max === "number" ? { max: p.max } : {}),
        };
      }),
    },
    code: unfence(typeof record.code === "string" ? record.code : ""),
    explanation: text(record.explanation),
    ...(text(record.reason) ? { reason: text(record.reason) } : {}),
  };
}
