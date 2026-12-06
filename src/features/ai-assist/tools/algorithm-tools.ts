import type {
  AiToolDefinition,
  JsonSchema,
} from "../../../../shared/ai-protocol";

import type { InputType } from "~/features/visualizer/inputs";

/** The part of an algorithm definition the tool catalog is generated from. */
export type AlgorithmLike = {
  id: string;
  title: string;
  description: string;
  inputs: InputType[];
  ai?: {
    questions: string[];
    requires?: { directed?: boolean; weighted?: boolean };
  };
};

/** Example questions kept per algorithm in compact prompts. */
export const COMPACT_QUESTIONS = 2;

/**
 * What the model reads about one algorithm besides its parameters: the
 * description, questions it answers and what the graph must have.
 * `Answers: "…"; "…". Needs a directed graph.`
 */
export function describeAlgorithm(
  algorithm: AlgorithmLike,
  compact = false
): string {
  const description = algorithm.description.trim();
  const parts = [
    `${algorithm.title}. ${description}${/[.!?]$/.test(description) ? "" : "."}`,
  ];
  const questions = (algorithm.ai?.questions ?? []).slice(
    0,
    compact ? COMPACT_QUESTIONS : undefined
  );
  if (questions.length) {
    parts.push(`Answers: ${questions.map((q) => `"${q}"`).join("; ")}.`);
  }
  const needs = [
    algorithm.ai?.requires?.directed ? "a directed graph" : null,
    algorithm.ai?.requires?.weighted ? "edge weights" : null,
  ].filter(Boolean);
  if (needs.length) parts.push(`Needs ${needs.join(" and ")}.`);
  return parts.join(" ");
}

const TOOL_PREFIX = "run_";

/**
 * Field every tool takes besides its own parameters: one sentence, in the
 * English, saying why this action answers the question. Shown to the
 * user; never passed to the algorithm.
 */
export const REASON_KEY = "reason";

export const reasonSchema: JsonSchema = {
  type: "string",
  description:
    "One sentence in English saying why this action answers the question, and naming anything the user still has to provide",
};

export const algorithmToolName = (algorithmId: string) =>
  `${TOOL_PREFIX}${algorithmId.replace(/-/g, "_")}`;

/** True for inputs the model may fill; the rest are left to the user. */
export function isModelFillable(input: InputType): boolean {
  if (input.type === "number" || input.type === "switch") return true;
  if (input.type === "text") return true;
  return input.type === "algorithm-select" && input.source === "nodes";
}

function schemaForInput(input: InputType): JsonSchema | null {
  switch (input.type) {
    case "number": {
      const range = [
        input.min !== undefined ? `minimum ${input.min}` : null,
        input.max !== undefined ? `maximum ${input.max}` : null,
        input.defaultValue !== undefined
          ? `default ${input.defaultValue}`
          : null,
      ].filter(Boolean);
      return {
        type: "number",
        description: range.length
          ? `${input.displayName} (${range.join(", ")})`
          : input.displayName,
        ...(input.min !== undefined ? { minimum: input.min } : {}),
        ...(input.max !== undefined ? { maximum: input.max } : {}),
      };
    }
    case "switch":
      return { type: "boolean", description: input.displayName };
    case "text":
      return { type: "string", description: input.displayName };
    case "algorithm-select": {
      if (input.source !== "nodes") return null;
      const node: JsonSchema = {
        type: "string",
        description: `${input.displayName}: the node's name exactly as the user wrote it`,
      };
      return input.multiple
        ? {
            type: "array",
            items: { type: "string" },
            description: `${input.displayName}: node names exactly as the user wrote them`,
          }
        : node;
    }
    default:
      return null;
  }
}

/**
 * One tool per algorithm, generated from the same definitions the sidebar
 * uses, so the catalog cannot drift from the app. Only parameters the user
 * actually stated are required from the model: everything is optional, and
 * the dialog shows what is still missing.
 */
export function buildAlgorithmTools(
  algorithms: readonly AlgorithmLike[],
  compact = false
): AiToolDefinition[] {
  return algorithms.map((algorithm) => {
    const properties: Record<string, JsonSchema> = {
      [REASON_KEY]: reasonSchema,
    };
    for (const input of algorithm.inputs) {
      const schema = schemaForInput(input);
      if (schema) properties[input.key] = schema;
    }
    return {
      name: algorithmToolName(algorithm.id),
      description: describeAlgorithm(algorithm, compact),
      inputSchema: {
        type: "object",
        properties,
        required: [REASON_KEY],
        additionalProperties: false,
      },
    };
  });
}

/**
 * How algorithms are offered to the model. "per-algorithm" is one tool each
 * (precise schemas, about 18k characters for 32 algorithms); "single" is one
 * `run_algorithm` tool with a text catalog (about a quarter of that). Both
 * are validated the same way locally.
 */
export type AlgorithmToolMode = "per-algorithm" | "single";

export const RUN_ALGORITHM_TOOL = "run_algorithm";

/** `damping_factor (number 0-1, default 0.85)`, as one catalog entry. */
function describeInput(input: InputType): string | null {
  if (!isModelFillable(input)) return null;
  switch (input.type) {
    case "number": {
      const range =
        input.min !== undefined || input.max !== undefined
          ? ` ${input.min ?? ""}-${input.max ?? ""}`
          : "";
      const fallback =
        input.defaultValue !== undefined
          ? `, default ${input.defaultValue}`
          : "";
      return `${input.key} (number${range}${fallback})`;
    }
    case "switch":
      return `${input.key} (true/false)`;
    case "text":
      return `${input.key} (text)`;
    case "algorithm-select":
      return input.multiple
        ? `${input.key} (list of node names)`
        : `${input.key} (node name)`;
    default:
      return null;
  }
}

/** One line per algorithm: id, what it is for, its parameters. */
export function algorithmCatalog(
  algorithms: readonly AlgorithmLike[],
  compact = false
): string {
  return algorithms
    .map((algorithm) => {
      const params = algorithm.inputs
        .map(describeInput)
        .filter((p): p is string => p !== null);
      return `- ${algorithm.id}: ${describeAlgorithm(algorithm, compact)}${params.length ? ` Parameters: ${params.join(", ")}.` : ""}`;
    })
    .join("\n");
}

export function buildRunAlgorithmTool(
  algorithms: readonly AlgorithmLike[],
  compact = false
): AiToolDefinition {
  return {
    name: RUN_ALGORITHM_TOOL,
    description: `Run one graph algorithm. Choose it by id from this catalog:\n${algorithmCatalog(algorithms, compact)}`,
    inputSchema: {
      type: "object",
      properties: {
        algorithm: {
          type: "string",
          enum: algorithms.map((a) => a.id),
          description: "The algorithm's id from the catalog",
        },
        [REASON_KEY]: reasonSchema,
        parameters: {
          type: "object",
          description:
            "That algorithm's parameters, by the names in the catalog. Only those the user stated; leave the rest out.",
        },
      },
      required: ["algorithm", REASON_KEY],
      additionalProperties: false,
    },
  };
}

/**
 * A `run_algorithm` call in the form of the per-algorithm tools, so the rest
 * of the pipeline sees one shape: `run_page_rank {damping_factor, reason}`.
 */
export function normalizeAlgorithmCall(call: {
  name: string;
  input: unknown;
}): { name: string; input: unknown } {
  if (call.name !== RUN_ALGORITHM_TOOL) return call;
  const input =
    typeof call.input === "object" && call.input !== null
      ? (call.input as Record<string, unknown>)
      : {};
  const id = typeof input.algorithm === "string" ? input.algorithm : "";
  // Small models also send `parameters` as a JSON string, or put the
  // parameters next to `algorithm` instead of inside it: keep both.
  let raw: unknown = input.parameters;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = {};
    }
  }
  const parameters =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const { algorithm: _a, parameters: _p, ...beside } = input;
  delete beside[REASON_KEY];
  return {
    name: algorithmToolName(id.trim().toLowerCase().replace(/_/g, "-")),
    input: { ...beside, ...parameters, [REASON_KEY]: input[REASON_KEY] },
  };
}

export function findAlgorithmByToolName<T extends AlgorithmLike>(
  toolName: string,
  algorithms: readonly T[]
): T | null {
  return (
    algorithms.find(
      (algorithm) => algorithmToolName(algorithm.id) === toolName
    ) ?? null
  );
}
