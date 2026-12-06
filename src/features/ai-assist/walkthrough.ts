import type { AiToolDefinition, JsonSchema } from "../../../shared/ai-protocol";

import {
  choiceFacts,
  describeChoiceFacts,
  type ChoiceFacts,
} from "./algorithm-choice";
import type { AssistOutcome, AssistStep, ChatRequest } from "./assistant";
import {
  describeGraphSchema,
  hasEdgeWeights,
  type GraphSchemaSource,
} from "./graph-schema";
import {
  algorithmCatalog,
  isModelFillable,
  type AlgorithmLike,
} from "./tools/algorithm-tools";

/**
 * "How was this written?": a walkthrough of a draft the assistant already
 * made (a built-in algorithm with its parameters, a query, or a custom
 * algorithm), asked for on demand. Two kinds of content, kept apart:
 *
 * - facts the app knows itself: which parameter values came from AI assist,
 *   which are defaults, which nodes the names were matched to, and how the
 *   draft was checked. Computed here, never asked of the model.
 * - the model's account of why the draft is written the way it is: the
 *   approach, one note per piece of the draft, and the obvious alternative.
 *   Each piece must quote the draft; pieces that do not are dropped, so a
 *   note can never describe code that is not there.
 *
 * The request carries the question, the draft and the schema: no result
 * data and no stored values, the same as the question that made the draft.
 */

export const WALKTHROUGH_TOOL_NAME = "walk_through_draft";

export const MAX_WALKTHROUGH_PARTS = 8;

/** Drafts a walkthrough can be asked for. */
export type WalkableOutcome = Extract<
  AssistOutcome,
  { kind: "algorithm" | "cypher" | "custom-algorithm" }
>;

export const isWalkable = (
  outcome: AssistOutcome | null | undefined
): outcome is WalkableOutcome =>
  outcome?.kind === "algorithm" ||
  outcome?.kind === "cypher" ||
  outcome?.kind === "custom-algorithm";

/** Where a parameter's value in the dialog comes from. */
export type ParameterSource = "assist" | "default" | "dialog";

export type ParameterFact = {
  name: string;
  /** As shown to the user; null when the user still has to choose it. */
  value: string | null;
  source: ParameterSource;
};

export type WalkthroughPart = {
  /** The fragment of the draft, as quoted by the model. */
  code: string;
  why: string;
};

/** Why a built-in algorithm was chosen over the others closest to the question. */
export type AlgorithmChoice = {
  /** Computed by the app, not the model. */
  facts: ChoiceFacts;
  /** The model's account, written from the facts. */
  why: string | null;
  /** One entry per candidate the model compared, each one from `facts`. */
  compared: { title: string; whyNot: string }[];
};

export type Walkthrough = {
  approach: string;
  parts: WalkthroughPart[];
  alternatives: string | null;
  /** Built-in algorithms only. */
  choice?: AlgorithmChoice;
  /** Pieces the model described that are not in the draft, left out. */
  dropped: number;
};

export type WalkthroughState =
  | { status: "running" }
  | {
      status: "done";
      walkthrough: Walkthrough;
      /**
       * How many turns the conversation had when it was explained: the
       * questions from there on are its follow-ups until one of them makes
       * a new draft.
       */
      at?: number;
    }
  | { status: "error"; message: string };

/** What the explanation is called, by what the draft is. */
export function walkthroughLabels(kind: WalkableOutcome["kind"]) {
  switch (kind) {
    case "algorithm":
      return {
        button: "Why this algorithm?",
        heading: "Why this algorithm",
        loading: "Asking the model why this algorithm was chosen…",
      };
    case "cypher":
      return {
        button: "How was this query written?",
        heading: "How this query was written",
        loading: "Asking the model how this query was written…",
      };
    case "custom-algorithm":
      return {
        button: "How was this code written?",
        heading: "How this code was written",
        loading: "Asking the model how this code was written…",
      };
  }
}

// ---- facts from the app ----

const show = (value: unknown): string =>
  typeof value === "string" ? value : JSON.stringify(value);

/**
 * Every parameter of a built-in algorithm proposal and where its value
 * comes from, as the dialog will show it. Node values are shown as the
 * node they were matched to.
 */
export function parameterFacts(
  proposal: Extract<AssistOutcome, { kind: "algorithm" }>["proposal"]
): ParameterFact[] {
  const facts: ParameterFact[] = [];
  for (const input of proposal.algorithm.inputs) {
    const name = input.displayName;
    if (input.key in proposal.values) {
      const nodes = proposal.resolved.filter((r) => r.input === name);
      facts.push({
        name,
        value: nodes.length
          ? nodes.map((n) => n.label).join(", ")
          : show(proposal.values[input.key]),
        source: "assist",
      });
      continue;
    }
    const fallback =
      "defaultValue" in input && input.defaultValue !== undefined
        ? input.defaultValue
        : undefined;
    if (fallback !== undefined && isModelFillable(input)) {
      facts.push({ name, value: show(fallback), source: "default" });
    } else if (input.required || fallback === undefined) {
      facts.push({ name, value: null, source: "dialog" });
    }
  }
  return facts;
}

/** The app's facts about the choice, for a built-in algorithm proposal. */
export function walkthroughChoiceFacts(
  question: string,
  outcome: WalkableOutcome,
  algorithms: readonly AlgorithmLike[],
  graph: GraphSchemaSource,
  familyOf?: (id: string) => string | null
): ChoiceFacts | null {
  if (outcome.kind !== "algorithm") return null;
  return choiceFacts(
    question,
    outcome.proposal.algorithm,
    algorithms,
    { directed: graph.directed, weighted: hasEdgeWeights(graph) },
    familyOf
  );
}

/** How the draft was checked before it was shown: from the turn's trace. */
export const checkSteps = (steps: readonly AssistStep[]) =>
  steps.filter((step) => step.kind !== "model" && step.kind !== "read");

// ---- the request ----

export const WALKTHROUGH_RULES = `You explain to a user how a draft answer to their graph question was written and why it is written that way, so they can check it and learn from it. The draft is in <draft>; the app already wrote and checked it. Do not change it, run it, or propose another draft.

Call \`${WALKTHROUGH_TOOL_NAME}\` once:
- approach: two to four sentences. Say how the question became this draft: which words of the question led to which part, and why this approach answers it. For a built-in algorithm, say what it computes and how its result answers the question; why it was chosen over the others goes in \`why_this_algorithm\`, so do not repeat that here. For a query, say which pattern it matches in the graph and how the matched rows become the answer. For a custom algorithm, say what the code computes step by step.
- parts: the pieces of the draft, in the order they appear, at most ${MAX_WALKTHROUGH_PARTS}. For a query: one entry per clause or meaningful fragment (the MATCH pattern, a WHERE condition, an aggregation, ORDER BY, LIMIT). For a built-in algorithm: one entry per parameter listed in <draft>. For a custom algorithm: one entry per important step of the code. \`code\` copies the fragment exactly as it is written in <draft> (for a parameter, its name as listed there). \`why\` says in one or two plain sentences what the piece does and why it is written this way, for someone who does not know Cypher or the algorithm.
- why_this_algorithm and compared, only for a built-in algorithm: \`why_this_algorithm\` is two or three sentences on why this algorithm and not another built-in, written from <choice_facts>: if the user named it, say so; otherwise say which words of the question match what it computes (its closest example question shows the kind of question it is for). If the graph lacks something it needs, say what that changes. \`compared\` has one entry for each algorithm listed in <choice_facts> as closest to the question, and no others: \`algorithm\` is its name exactly as listed, \`why_not\` one sentence on what it computes differently from what the question asks, or what this graph lacks for it.
- alternatives: one or two sentences naming the most obvious other way to answer (another algorithm, a query instead of an algorithm or the reverse, a different pattern) and why the draft does not use it. Leave it out if there is none.

<conversation>, when present, holds the earlier turns of this conversation: use it to understand what the question refers to ("now from Bob", "the same for routes").

Use only what is in <conversation>, <question>, <draft>, <checks>, <choice_facts>, <graph_schema> and <algorithms>. Do not invent results, numbers or node names. Write in English.`;

const choiceProperties: Record<string, JsonSchema> = {
  why_this_algorithm: {
    type: "string",
    description:
      "Two or three sentences in English: why this built-in algorithm and not another, from <choice_facts>",
  },
  compared: {
    type: "array",
    items: {
      type: "object",
      properties: {
        algorithm: {
          type: "string",
          description:
            "An algorithm's name exactly as listed in <choice_facts>",
        },
        why_not: {
          type: "string",
          description:
            "One sentence: what it computes differently from what the question asks, or what this graph lacks for it",
        },
      },
      required: ["algorithm", "why_not"],
      additionalProperties: false,
    },
    description:
      "One entry per algorithm listed in <choice_facts> as closest to the question",
  },
};

/** The tool, with the choice fields for a built-in algorithm. */
export const walkthroughTool = (withChoice: boolean): AiToolDefinition => ({
  name: WALKTHROUGH_TOOL_NAME,
  description:
    "Explain how the draft in <draft> answers the question and why each piece is written the way it is.",
  inputSchema: {
    type: "object",
    properties: {
      approach: {
        type: "string",
        description:
          "Two to four sentences in English: how the question became this draft, and why this approach answers it",
      },
      parts: {
        type: "array",
        maxItems: MAX_WALKTHROUGH_PARTS,
        items: {
          type: "object",
          properties: {
            code: {
              type: "string",
              description:
                "A fragment copied exactly from <draft>, or a parameter name listed there",
            },
            why: {
              type: "string",
              description:
                "One or two plain sentences: what this piece does and why it is written this way",
            },
          },
          required: ["code", "why"],
          additionalProperties: false,
        },
        description: "The pieces of the draft, in the order they appear",
      },
      alternatives: {
        type: "string",
        description:
          "The most obvious other way to answer and why the draft does not use it",
      },
      ...(withChoice ? choiceProperties : {}),
    },
    required: [
      "approach",
      "parts",
      ...(withChoice ? ["why_this_algorithm", "compared"] : []),
    ],
    additionalProperties: false,
  },
});

const block = (tag: string, body: string) => `<${tag}>\n${body}\n</${tag}>`;

/** The draft as the model reads it, and the strings its pieces may quote. */
function draftText(outcome: WalkableOutcome): {
  body: string;
  quotable: string[];
} {
  switch (outcome.kind) {
    case "cypher":
      return {
        body: `Kind: Kuzu Cypher query (read-only).\n${outcome.query}`,
        quotable: [outcome.query],
      };
    case "algorithm": {
      const { algorithm } = outcome.proposal;
      const facts = parameterFacts(outcome.proposal);
      const lines = facts.map(
        (fact) =>
          `- ${fact.name}: ${fact.value ?? "(not set: the user chooses it)"}${fact.source === "default" ? " (default)" : ""}`
      );
      return {
        body: [
          `Kind: built-in algorithm "${algorithm.title}" (id ${algorithm.id}).`,
          lines.length ? `Parameters:\n${lines.join("\n")}` : "No parameters.",
        ].join("\n"),
        quotable: [
          algorithm.title,
          algorithm.id,
          ...algorithm.inputs.flatMap((i) => [i.displayName, i.key]),
        ],
      };
    }
    case "custom-algorithm": {
      const { manifest, code } = outcome.draft;
      return {
        body: [
          `Kind: custom algorithm "${manifest.name}", written for this question. Output: ${manifest.output}.`,
          manifest.params.length
            ? `Parameters: ${manifest.params.map((p) => `${p.key} (${p.label})`).join(", ")}.`
            : "No parameters.",
          manifest.edgeTables?.length
            ? `Runs on the relationship tables: ${manifest.edgeTables.join(", ")}.`
            : null,
          `Code:\n${code}`,
        ]
          .filter(Boolean)
          .join("\n"),
        quotable: [code, ...manifest.params.flatMap((p) => [p.key, p.label])],
      };
    }
  }
}

export function buildWalkthroughRequest(
  question: string,
  outcome: WalkableOutcome,
  context: {
    graph: GraphSchemaSource;
    algorithms: readonly AlgorithmLike[];
    steps: readonly AssistStep[];
    /** From `walkthroughChoiceFacts`, for a built-in algorithm. */
    choice: ChoiceFacts | null;
    /** The <conversation> section of the turns before this one, if any. */
    conversation?: string | null;
  }
): ChatRequest {
  const draft = draftText(outcome);
  const reason =
    outcome.kind === "cypher"
      ? [outcome.reason, outcome.explanation].filter(Boolean).join(" ")
      : outcome.reason;
  const notes =
    outcome.kind === "algorithm"
      ? [...(outcome.proposal.warnings ?? []), ...outcome.proposal.notes]
      : outcome.kind === "cypher" && outcome.warning
        ? [outcome.warning]
        : [];
  const checks = checkSteps(context.steps).map((s) => `- ${s.text}`);
  const graphFacts = `The graph is ${context.graph.directed ? "directed" : "undirected"} and ${hasEdgeWeights(context.graph) ? "has" : "has no"} numeric edge weights.`;
  // The algorithm drafted, in full; the others by name only, so the model
  // can say why one of them was not used.
  const chosen =
    outcome.kind === "algorithm" ? outcome.proposal.algorithm : null;
  const algorithms = [
    chosen ? algorithmCatalog([chosen]) : null,
    `Other built-in algorithms: ${context.algorithms
      .filter((a) => a !== chosen)
      .map((a) => a.title)
      .join(", ")}.`,
  ]
    .filter(Boolean)
    .join("\n");
  const system = [
    WALKTHROUGH_RULES,
    [
      block("graph", graphFacts),
      outcome.kind === "algorithm"
        ? null
        : block("graph_schema", describeGraphSchema(context.graph)),
      block("algorithms", algorithms),
    ]
      .filter(Boolean)
      .join("\n\n"),
  ];
  const message = [
    context.conversation ?? null,
    block("question", question),
    block("draft", draft.body),
    reason ? block("stated_reason", reason) : null,
    context.choice && chosen
      ? block("choice_facts", describeChoiceFacts(context.choice, chosen.title))
      : null,
    checks.length || notes.length
      ? block("checks", [...checks, ...notes.map((n) => `- ${n}`)].join("\n"))
      : null,
  ]
    .filter(Boolean)
    .join("\n\n");
  return {
    system,
    tools: [walkthroughTool(context.choice !== null)],
    messages: [{ role: "user", content: message }],
    toolChoice: "required",
  };
}

// ---- reading the answer ----

const squash = (text: string) =>
  text.toLowerCase().replace(/\s+/g, " ").replace(/;\s*$/, "").trim();

const str = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

/**
 * The model's walkthrough, with every piece checked against the draft: a
 * piece whose `code` is not in it (ignoring case and spacing) is dropped.
 * Query and code pieces are put in the order they appear in the draft.
 * Null when there is no approach to show.
 */
export function readWalkthrough(
  input: unknown,
  outcome: WalkableOutcome,
  facts: ChoiceFacts | null = null
): Walkthrough | null {
  if (typeof input !== "object" || input === null) return null;
  const record = input as Record<string, unknown>;
  const approach = str(record.approach, 1500);
  if (!approach) return null;
  const { quotable } = draftText(outcome);
  const exact = outcome.kind === "algorithm";
  const haystacks = quotable.map(squash);
  let dropped = 0;
  const parts: (WalkthroughPart & { at: number })[] = [];
  for (const item of Array.isArray(record.parts) ? record.parts : []) {
    if (typeof item !== "object" || item === null) continue;
    const part = item as Record<string, unknown>;
    const code = str(part.code, 600);
    const why = str(part.why, 600);
    if (!code || !why) continue;
    const needle = squash(code.replace(/^`+|`+$/g, ""));
    const at = exact
      ? haystacks.indexOf(needle)
      : (haystacks[0]?.indexOf(needle) ?? -1);
    const found =
      at >= 0 || (!exact && haystacks.slice(1).some((h) => h === needle));
    if (!needle || !found) {
      dropped++;
      continue;
    }
    if (parts.some((p) => squash(p.code) === needle)) continue;
    parts.push({ code, why, at: at >= 0 ? at : Number.MAX_SAFE_INTEGER });
  }
  // In the order of the draft (for an algorithm, of its parameters).
  parts.sort((a, b) => a.at - b.at);
  return {
    approach,
    parts: parts
      .slice(0, MAX_WALKTHROUGH_PARTS)
      .map(({ code, why }) => ({ code, why })),
    alternatives: str(record.alternatives, 800),
    ...(facts ? { choice: readChoice(record, facts, () => dropped++) } : {}),
    dropped,
  };
}

const sameName = (a: string) => a.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * The model's comparison, kept only for the candidates the app listed: an
 * algorithm it compares against that is not among them is dropped.
 */
function readChoice(
  record: Record<string, unknown>,
  facts: ChoiceFacts,
  drop: () => void
): AlgorithmChoice {
  const compared: AlgorithmChoice["compared"] = [];
  for (const item of Array.isArray(record.compared) ? record.compared : []) {
    if (typeof item !== "object" || item === null) continue;
    const entry = item as Record<string, unknown>;
    const name = str(entry.algorithm, 120);
    const whyNot = str(entry.why_not, 600);
    if (!name || !whyNot) continue;
    const candidate = facts.candidates.find(
      (c) =>
        sameName(c.title) === sameName(name) ||
        sameName(c.id) === sameName(name)
    );
    if (!candidate) {
      drop();
      continue;
    }
    if (compared.some((c) => c.title === candidate.title)) continue;
    compared.push({ title: candidate.title, whyNot });
  }
  // In the app's order: most similar to the question first.
  const order = facts.candidates.map((c) => c.title);
  compared.sort((a, b) => order.indexOf(a.title) - order.indexOf(b.title));
  return { facts, why: str(record.why_this_algorithm, 1200), compared };
}

// ---- follow-ups in the chat ----

/** The explanation as the model gave it, as plain lines. */
export function renderWalkthrough(walkthrough: Walkthrough): string {
  const { approach, parts, alternatives, choice } = walkthrough;
  return [
    approach,
    choice?.why ?? null,
    ...(choice?.compared ?? []).map((c) => `Not ${c.title}: ${c.whyNot}`),
    ...parts.map((p) => `${p.code}: ${p.why}`),
    alternatives ? `Another way: ${alternatives}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * What goes in <explanation> when the user follows up on an explanation in
 * the chat: which draft it explains, the app's facts about it (parameter
 * sources, the close algorithms) and the model's explanation. Sent only
 * with such a follow-up, never otherwise.
 */
export function explanationText(
  question: string,
  outcome: WalkableOutcome,
  walkthrough: Walkthrough
): string {
  const draft =
    outcome.kind === "cypher"
      ? `The query drafted for "${question}":\n${outcome.query}`
      : outcome.kind === "algorithm"
        ? `The built-in algorithm ${outcome.proposal.algorithm.title} proposed for "${question}".`
        : `The custom algorithm "${outcome.draft.manifest.name}" written for "${question}".`;
  const parameters =
    outcome.kind === "algorithm"
      ? parameterFacts(outcome.proposal).map(
          (f) =>
            `- ${f.name}: ${f.value ?? "not set"} (${f.source === "assist" ? "set by AI assist" : f.source === "default" ? "default" : "the user chooses it"})`
        )
      : [];
  const facts = walkthrough.choice?.facts;
  return [
    draft,
    parameters.length ? `Parameters:\n${parameters.join("\n")}` : null,
    facts?.candidates.length
      ? `Close algorithms the app found: ${facts.candidates.map((c) => c.title).join(", ")}.`
      : null,
    `Explanation given:\n${renderWalkthrough(walkthrough)}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
