import type { AiToolDefinition } from "../../../../shared/ai-protocol";

import { REASON_KEY, reasonSchema } from "./algorithm-tools";

/**
 * For questions that need several actions where a later one uses an earlier
 * result ("shortest paths between the top three by PageRank"). The plan only
 * lists requests; the user sends each one, and each goes through the normal
 * tools and checks. Nothing runs by itself.
 */
export const PLAN_TOOL_NAME = "propose_plan";

export const MIN_PLAN_STEPS = 2;
export const MAX_PLAN_STEPS = 4;
/** In plan mode the user asked for a plan: one step is fine, and up to six. */
export const MAX_PLAN_MODE_STEPS = 6;
const MAX_STEP_CHARS = 300;

export type PlanStepKind = "algorithm" | "query" | "explain";
export type PlanStep = { request: string; kind: PlanStepKind };

const KINDS: readonly PlanStepKind[] = ["algorithm", "query", "explain"];

/**
 * The plan tool for this workspace. Without the query tool (in-memory) a
 * step cannot be a query, so the schema does not offer it.
 */
export function buildPlanTool(
  queriesAvailable: boolean,
  planMode = false
): AiToolDefinition {
  const kinds = queriesAvailable
    ? KINDS
    : KINDS.filter((kind) => kind !== "query");
  const carriedBy = queriesAvailable
    ? "one algorithm, one query or one explanation"
    : "one algorithm or one explanation (this workspace has no query tool)";
  const [min, max] = planMode
    ? [1, MAX_PLAN_MODE_STEPS]
    : [MIN_PLAN_STEPS, MAX_PLAN_STEPS];
  return {
    name: PLAN_TOOL_NAME,
    description: planMode
      ? `Propose ${min} to ${max} steps that answer the question. After the user approves them, the app carries them out in order, and each later step sees the results of the steps before it. Each step must be answerable by ${carriedBy}.`
      : `Propose ${min} to ${max} steps for a question that needs several actions, where a later step uses the result of an earlier one. Each step is one request the user will send on its own, in order; it must be answerable by ${carriedBy}. Use only when a single action cannot answer the question.`,
    inputSchema: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          minItems: min,
          maxItems: max,
          items: {
            type: "object",
            properties: {
              request: {
                type: "string",
                description:
                  'The step as a request the user could type, specific enough to carry out alone. A later step may refer to the previous result ("the top three nodes of that ranking").',
              },
              kind: {
                type: "string",
                enum: [...kinds],
                description: `What carries the step out: ${carriedBy}`,
              },
            },
            required: ["request", "kind"],
            additionalProperties: false,
          },
        },
        [REASON_KEY]: reasonSchema,
      },
      required: ["steps", REASON_KEY],
      additionalProperties: false,
    },
  };
}

/**
 * The steps of a plan call, cleaned up: blank steps dropped, long ones cut,
 * at most `MAX_PLAN_STEPS`. A step given as a bare string is accepted, as
 * small models sometimes write it that way. Null when no step is left.
 */
export function readPlan(
  input: unknown,
  max = MAX_PLAN_STEPS
): { steps: PlanStep[]; reason: string } | null {
  const record =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>)
      : {};
  const raw = Array.isArray(record.steps) ? record.steps : [];
  const steps: PlanStep[] = [];
  for (const item of raw) {
    const step =
      typeof item === "string"
        ? { request: item, kind: undefined }
        : typeof item === "object" && item !== null
          ? (item as Record<string, unknown>)
          : null;
    const request =
      typeof step?.request === "string"
        ? step.request.trim().slice(0, MAX_STEP_CHARS)
        : "";
    if (!request) continue;
    const kind = KINDS.find((k) => k === step?.kind) ?? "algorithm";
    steps.push({ request, kind });
  }
  if (steps.length === 0) return null;
  const reason =
    typeof record[REASON_KEY] === "string"
      ? (record[REASON_KEY] as string).trim()
      : "";
  return { steps: steps.slice(0, max), reason };
}
