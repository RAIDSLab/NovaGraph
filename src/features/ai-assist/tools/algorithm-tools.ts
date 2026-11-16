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
};

const TOOL_PREFIX = "run_";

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
  algorithms: readonly AlgorithmLike[]
): AiToolDefinition[] {
  return algorithms.map((algorithm) => {
    const properties: Record<string, JsonSchema> = {};
    for (const input of algorithm.inputs) {
      const schema = schemaForInput(input);
      if (schema) properties[input.key] = schema;
    }
    return {
      name: algorithmToolName(algorithm.id),
      description: `${algorithm.title}. ${algorithm.description}`,
      inputSchema: {
        type: "object",
        properties,
        additionalProperties: false,
      },
    };
  });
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
