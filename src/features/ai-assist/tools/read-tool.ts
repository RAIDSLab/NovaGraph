import type { AiToolDefinition } from "../../../../shared/ai-protocol";
import {
  MAX_READ_ENTRIES,
  MAX_READ_NODES,
  type ReadRequest,
} from "../result-reader";

export const READ_TOOL_NAME = "read_result";

/** Reads allowed while answering one question with the compact rules. */
export const MAX_READS = 2;

/**
 * The hard cap for the full and descriptive rules (rules v38). Within it the
 * model decides how many reads it needs and how large each one is; every
 * read result says how many are left and what the question has cost so far.
 */
export const MAX_READS_CAP = 4;

/**
 * Offered only when a shared result's card was shortened. The model gets a
 * small card every turn and reads the rest only when a question needs it,
 * so the prompt stays the same size however large the graph is.
 */
export function buildReadTool(maxReads: number): AiToolDefinition {
  return {
    name: READ_TOOL_NAME,
    description: `Read entries of <latest_result> that its card leaves out, then answer with another tool. Use it only when the question needs entries the card does not show (a rank below the top, where a named node is, a whole community or layer). Up to ${maxReads} reads per question; choose the range each one needs.`,
    inputSchema: {
      type: "object",
      properties: {
        part: {
          type: "string",
          description:
            "Which list to read, as named in the card's 'More:' line. Leave out when there is only one.",
        },
        from: {
          type: "integer",
          minimum: 1,
          description: `First position to return, 1-based. Ranked lists are ordered highest first. At most ${MAX_READ_ENTRIES} entries per read.`,
        },
        to: {
          type: "integer",
          minimum: 1,
          description: "Last position to return, inclusive",
        },
        nodes: {
          type: "array",
          items: { type: "string" },
          maxItems: MAX_READ_NODES,
          description:
            "Node names to find: returns each one's rank, or which entry contains it and where",
        },
      },
      additionalProperties: false,
    },
  };
}

export function readReadRequest(input: unknown): ReadRequest {
  if (typeof input !== "object" || input === null) return {};
  const record = input as Record<string, unknown>;
  const int = (value: unknown) => {
    const n = typeof value === "string" ? Number(value) : value;
    return typeof n === "number" && Number.isFinite(n)
      ? Math.floor(n)
      : undefined;
  };
  return {
    part: typeof record.part === "string" ? record.part : undefined,
    from: int(record.from),
    to: int(record.to),
    nodes: Array.isArray(record.nodes)
      ? record.nodes.filter((n): n is string => typeof n === "string")
      : typeof record.nodes === "string"
        ? [record.nodes]
        : undefined,
  };
}
