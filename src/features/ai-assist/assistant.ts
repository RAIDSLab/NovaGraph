import type {
  AiChatMessage,
  AiToolCall,
  AiToolDefinition,
} from "../../../shared/ai-protocol";

import { inspectCypherDraft } from "./cypher-guard";
import { describeGraphSchema, type GraphSchemaSource } from "./graph-schema";
import type { NodeLike } from "./resolve-node";
import {
  buildAlgorithmTools,
  type AlgorithmLike,
} from "./tools/algorithm-tools";
import { CYPHER_TOOL_NAME, cypherTool } from "./tools/cypher-tool";
import { interpretAlgorithmCall, type AlgorithmProposal } from "./validate";

export type AssistRules = { base: string; baseCompact: string; cypher: string };

export type AssistContext<T extends AlgorithmLike = AlgorithmLike> = {
  rules: AssistRules;
  algorithms: readonly T[];
  graph: GraphSchemaSource & { nodes: readonly NodeLike[] };
  /** Only persistent workspaces have a query editor. */
  allowCypher: boolean;
  /** Use the short rules, for small local models with little context. */
  compact: boolean;
};

export type ChatFn = (request: {
  system: string[];
  tools: AiToolDefinition[];
  messages: AiChatMessage[];
}) => Promise<{ toolCall: AiToolCall | null; text: string }>;

export type ExplainFn = (
  query: string
) => Promise<{ ok: true } | { ok: false; error: string }>;

export type AssistOutcome<T extends AlgorithmLike = AlgorithmLike> =
  | { kind: "algorithm"; proposal: AlgorithmProposal<T> }
  | {
      kind: "cypher";
      query: string;
      explanation: string;
      warning: string | null;
    }
  | { kind: "message"; text: string }
  | { kind: "error"; message: string };

/**
 * Everything sent to the model. Rules and tools come first and are identical
 * for every request in a workspace mode, so providers can cache them; the
 * second system block carries only the schema, never stored values.
 */
export function buildRequest(question: string, context: AssistContext) {
  const rules = [
    context.compact ? context.rules.baseCompact : context.rules.base,
  ];
  const tools = buildAlgorithmTools(context.algorithms);
  const facts: string[] = [];

  if (context.allowCypher) {
    rules.push(context.rules.cypher);
    tools.push(cypherTool);
    facts.push(
      "Schema of the current graph:",
      describeGraphSchema(context.graph)
    );
  } else {
    facts.push(
      context.graph.directed
        ? "The current graph is directed."
        : "The current graph is undirected."
    );
  }

  return {
    system: [rules.join("\n\n").trim(), facts.join("\n").trim()],
    tools,
    messages: [{ role: "user", content: question }] as AiChatMessage[],
  };
}

function readDraft(call: AiToolCall) {
  const input =
    typeof call.input === "object" && call.input !== null
      ? (call.input as Record<string, unknown>)
      : {};
  return {
    query: typeof input.query === "string" ? input.query : "",
    explanation: typeof input.explanation === "string" ? input.explanation : "",
  };
}

const repairPrompt = (question: string, query: string, error: string) =>
  [
    question,
    "",
    "Your previous draft was:",
    query,
    "",
    "Kuzu rejected it with this error:",
    error,
    "",
    "Draft a corrected query.",
  ].join("\n");

/**
 * Ask the model for one action and check it locally before anything reaches
 * the UI. A drafted query is planned with EXPLAIN (never executed); if Kuzu
 * rejects it the model gets one chance to fix it, and a draft that still
 * fails is handed over together with the error rather than hidden.
 */
export async function runAssist<T extends AlgorithmLike>(
  question: string,
  context: AssistContext<T>,
  chat: ChatFn,
  explain: ExplainFn
): Promise<AssistOutcome<T>> {
  const request = buildRequest(question, context);
  const reply = await chat(request);

  if (!reply.toolCall) {
    return reply.text
      ? { kind: "message", text: reply.text }
      : { kind: "error", message: "The model returned an empty answer." };
  }

  if (reply.toolCall.name !== CYPHER_TOOL_NAME) {
    const result = interpretAlgorithmCall(
      reply.toolCall,
      context.algorithms,
      context.graph.nodes
    );
    return result.ok
      ? { kind: "algorithm", proposal: result.proposal }
      : { kind: "error", message: result.message };
  }

  if (!context.allowCypher) {
    return {
      kind: "error",
      message: "Queries are not available for this graph.",
    };
  }

  let draft = readDraft(reply.toolCall);
  for (let attempt = 0; ; attempt++) {
    const inspected = inspectCypherDraft(draft.query);
    if (!inspected.ok) return { kind: "error", message: inspected.reason };

    const checked = await explain(inspected.query);
    if (checked.ok) {
      return {
        kind: "cypher",
        query: inspected.query,
        explanation: draft.explanation,
        warning: null,
      };
    }
    if (attempt >= 1) {
      return {
        kind: "cypher",
        query: inspected.query,
        explanation: draft.explanation,
        warning: `Kuzu could not plan this draft: ${checked.error}`,
      };
    }

    const retry = await chat({
      ...request,
      messages: [
        {
          role: "user",
          content: repairPrompt(question, inspected.query, checked.error),
        },
      ],
    });
    if (retry.toolCall?.name !== CYPHER_TOOL_NAME) {
      return {
        kind: "cypher",
        query: inspected.query,
        explanation: draft.explanation,
        warning: `Kuzu could not plan this draft: ${checked.error}`,
      };
    }
    draft = readDraft(retry.toolCall);
  }
}
