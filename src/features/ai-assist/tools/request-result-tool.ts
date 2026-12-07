import type { AiToolDefinition } from "../../../../shared/ai-protocol";

import { REASON_KEY, reasonSchema } from "./algorithm-tools";

/**
 * Offered when result sharing is off and the conversation has results. The
 * model sees only their numbers and kinds in <available_results>; it asks
 * for one with this tool, and the user decides whether that result is sent.
 */
export const REQUEST_RESULT_TOOL_NAME = "request_result";

export const requestResultTool: AiToolDefinition = {
  name: REQUEST_RESULT_TOOL_NAME,
  description:
    "Ask the user to send one result listed in <available_results>, when answering the question needs that result's contents (its ranking, members, values). Result sharing is off, so the user sees your reason and decides whether to send it; if they agree, the same question is asked again with the result attached.",
  inputSchema: {
    type: "object",
    properties: {
      result: {
        type: "integer",
        minimum: 1,
        description: "The number of the result in <available_results>",
      },
      [REASON_KEY]: {
        ...reasonSchema,
        description:
          "One sentence in English, shown to the user, saying what you need from the result and why",
      },
    },
    required: ["result", REASON_KEY],
    additionalProperties: false,
  },
};

export function readResultRequest(input: unknown): {
  result: number | null;
  reason: string;
} {
  const record =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>)
      : {};
  const raw =
    typeof record.result === "string" ? Number(record.result) : record.result;
  return {
    result:
      typeof raw === "number" && Number.isInteger(raw) && raw >= 1 ? raw : null,
    reason:
      typeof record[REASON_KEY] === "string"
        ? (record[REASON_KEY] as string).trim()
        : "",
  };
}
