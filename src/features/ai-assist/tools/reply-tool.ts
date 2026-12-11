import type { AiToolDefinition } from "../../../../shared/ai-protocol";

export const REPLY_TOOL_NAME = "reply_to_user";

export const REPLY_KINDS = [
  "clarify",
  "answer",
  "out_of_scope",
  "cannot_do",
] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];

/** What kind of answer a clarifying question expects. */
export const REPLY_NEEDS = ["choice", "nodes", "text"] as const;
export type ReplyNeeds = (typeof REPLY_NEEDS)[number];

export const MAX_REPLY_OPTIONS = 4;

export type Reply = {
  kind: ReplyKind;
  message: string;
  /** Short answers the user can pick instead of typing. */
  options: string[];
  needs: ReplyNeeds | null;
};

/**
 * The structured way to answer without an action. Requiring every answer to
 * be a tool call gives each reply a fixed shape the app can check, instead of
 * free text it has to guess about.
 */
export const replyTool: AiToolDefinition = {
  name: REPLY_TOOL_NAME,
  description:
    "Answer the user without proposing an action: ask one clarifying question, answer a question about what was already done in this conversation, say the request is outside what NovaGraph can do, or explain why it cannot be done.",
  inputSchema: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: [...REPLY_KINDS],
        description:
          "clarify: you need one detail from the user. answer: the user asks about something already done in this conversation (why a draft is written so, what a part does, why one algorithm and not another) and asks for nothing new. out_of_scope: the request is not about analysing this graph. cannot_do: it is about the graph but no tool can do it (for example, changing data).",
      },
      message: {
        type: "string",
        description:
          "One or two short sentences in English to show the user; up to five for kind answer",
      },
      options: {
        type: "array",
        items: { type: "string" },
        maxItems: MAX_REPLY_OPTIONS,
        description:
          "For clarify: 2 to 4 short answers the user can pick, each one a complete reply in English. Omit when the answer is a node name or free text.",
      },
      needs: {
        type: "string",
        enum: [...REPLY_NEEDS],
        description:
          "For clarify: choice when options are given, nodes when the user must name one or more nodes, text otherwise",
      },
    },
    required: ["kind", "message"],
    additionalProperties: false,
  },
};

export function readReply(input: unknown): Reply | null {
  if (typeof input !== "object" || input === null) return null;
  const { kind, message, options, needs } = input as Record<string, unknown>;
  if (typeof message !== "string" || !message.trim()) return null;
  const choices = Array.isArray(options)
    ? [
        ...new Set(
          options
            .filter((option): option is string => typeof option === "string")
            .map((option) => option.trim())
            .filter((option) => option && option.length <= 120)
        ),
      ].slice(0, MAX_REPLY_OPTIONS)
    : [];
  const resolvedKind = REPLY_KINDS.includes(kind as ReplyKind)
    ? (kind as ReplyKind)
    : "clarify";
  const resolvedNeeds = REPLY_NEEDS.includes(needs as ReplyNeeds)
    ? (needs as ReplyNeeds)
    : choices.length > 0
      ? "choice"
      : null;
  return {
    kind: resolvedKind,
    message: message.trim(),
    options: resolvedKind === "clarify" ? choices : [],
    needs: resolvedKind === "clarify" ? resolvedNeeds : null,
  };
}
