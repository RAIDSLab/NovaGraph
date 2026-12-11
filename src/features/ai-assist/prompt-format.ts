/**
 * The one place that decides how text is laid out for the model. Every
 * request has the same shape:
 *
 *   system[0]  rules pack (stable; the cache boundary)
 *   system[1]  <workspace> … </workspace>
 *              <graph_schema> … </graph_schema>     (only when queries are on)
 *              <query_examples> … </query_examples> (same; built from this schema)
 *   user       <earlier_question> … </earlier_question>   one pair per earlier
 *   assistant  what was done then, in words             turn, oldest first
 *   …          (the fitted conversation; append-only, so it caches)
 *   user       <focus> … </focus>                  (nodes the conversation is about)
 *              <earlier_results> … </earlier_results> (results only)
 *              <latest_result> … </latest_result>  (results only)
 *              <available_results> … </available_results> (sharing off: numbers and kinds)
 *              <relevant_examples> … </relevant_examples> (queries closest to this question)
 *              <explanation> … </explanation>      (a follow-up on an explained draft)
 *              <question> … </question>
 *              plus <previous_draft> / <problem> / <task> on a repair,
 *              <read_result> / <task> after a read, and
 *              <routing_check> / <task> after the routing check;
 *              <budget> after a read and on a repair (format v15)
 *
 * The rules pack describes these tags to the model, so change both together
 * and bump PROMPT_FORMAT_VERSION.
 */

export const PROMPT_FORMAT_VERSION = 15;

const TAGS = [
  "workspace",
  "conversation",
  "earlier_question",
  "explanation",
  "latest_result",
  "earlier_results",
  "available_results",
  "focus",
  "query_examples",
  "relevant_examples",
  "graph_schema",
  "question",
  "previous_draft",
  "problem",
  "task",
  "read_result",
  "routing_check",
  "budget",
  // The generated-algorithm prompt's own sections.
  "graph",
  "previous_code",
  "previous_manifest",
  "problems",
  "algorithm_spec",
] as const;

const TAG_PATTERN = new RegExp(`<(/?)(${TAGS.join("|")})>`, "gi");

/**
 * Text from outside the app (the user's question, a model's draft, a Kuzu
 * error) must not be able to close or open one of our sections. Our tag names
 * are defused; every other `<`, as in `age < 30`, is left alone.
 */
export function escapeSection(text: string): string {
  return text.replace(
    TAG_PATTERN,
    (_, slash: string, name: string) => `‹${slash}${name}›`
  );
}

const section = (tag: (typeof TAGS)[number], body: string) =>
  `<${tag}>\n${body.trim()}\n</${tag}>`;

export type WorkspaceFacts = {
  persistent: boolean;
  directed: boolean;
  /** Some edge table has a numeric `weight` property (what igraph uses). */
  weighted: boolean;
  queriesAvailable: boolean;
  /** Whether results may be included in requests at all. */
  resultsShared: boolean;
};

export function workspaceSection(facts: WorkspaceFacts): string {
  return section(
    "workspace",
    [
      `mode: ${facts.persistent ? "persistent" : "in-memory"}`,
      `direction: ${facts.directed ? "directed" : "undirected"}`,
      `edge_weights: ${facts.weighted ? "yes" : "no"}`,
      `query_tool: ${facts.queriesAvailable ? "available" : "unavailable"}`,
      `results_shared: ${facts.resultsShared ? "yes" : "no"}`,
    ].join("\n")
  );
}

export function contextBlock(
  facts: WorkspaceFacts,
  schema: string | null,
  examples: string | null = null
) {
  return [
    workspaceSection(facts),
    ...(schema === null ? [] : [section("graph_schema", schema)]),
    ...(examples ? [section("query_examples", examples)] : []),
  ].join("\n\n");
}

/**
 * One earlier turn: what the user said and what the assistant did, as one
 * line (`summary`) and in full (`detail`: the whole query, parameters,
 * plan or reply). Which one is sent depends on what fits the context
 * window; see context-window.ts.
 */
export type HistoryTurn = {
  question: string;
  summary: string;
  detail?: string;
};

const oneLine = (text: string) =>
  escapeSection(text).replace(/\s+/g, " ").trim();

/** Multi-line text kept as lines, indented under its speaker. */
const block = (text: string) =>
  escapeSection(text)
    .trim()
    .split("\n")
    .map((line, index) => (index === 0 ? line : `  ${line}`))
    .join("\n");

/**
 * The conversation so far as messages of their own, oldest first: each
 * turn is the user's words, then what the assistant did, in words (it
 * answered with a tool call then; the rules say to do so again). Placed
 * before the question's message, they only grow at the end, so a provider
 * caches them from one question to the next. `omitted` older turns did
 * not fit the context window.
 */
export function historyMessages(
  history: readonly HistoryTurn[],
  omitted = 0
): { role: "user" | "assistant"; content: string }[] {
  return history.flatMap((turn, index) => [
    {
      role: "user" as const,
      content: [
        index === 0 && omitted > 0
          ? `(${omitted} earlier turn${omitted === 1 ? "" : "s"} left out to fit the context window)`
          : null,
        section("earlier_question", escapeSection(turn.question)),
      ]
        .filter((part): part is string => part !== null)
        .join("\n\n"),
    },
    {
      role: "assistant" as const,
      content: turn.detail
        ? escapeSection(turn.detail).trim()
        : oneLine(turn.summary),
    },
  ]);
}

/**
 * The conversation so far as one section, oldest first, for prompts that
 * are not a question to the assistant (an explanation, writing a custom
 * algorithm's code). `omitted` older turns did not fit.
 */
export function conversationSection(
  history: readonly HistoryTurn[],
  omitted = 0
): string | null {
  if (history.length === 0 && omitted === 0) return null;
  return section(
    "conversation",
    [
      omitted > 0
        ? `(${omitted} earlier turn${omitted === 1 ? "" : "s"} left out to fit the context window)`
        : null,
      ...history.map(
        (turn) =>
          `user: ${oneLine(turn.question)}\nassistant: ${turn.detail ? block(turn.detail) : oneLine(turn.summary)}`
      ),
    ]
      .filter((part): part is string => part !== null)
      .join("\n\n")
  );
}

/** A node the conversation is about, as `name (table)`. */
export type FocusNode = { name: string; table: string };

/** An earlier result, cut to its first lines. */
export type EarlierResult = {
  label: string;
  brief: string;
  unverified?: true;
  /** Computed before the graph was last edited. */
  outdated?: true;
};

/** The line an outdated result starts with, in every section that holds one. */
export const OUTDATED_LINE =
  "outdated: yes (computed before the graph was last edited; it describes the graph as it was then, not the current graph)";

/**
 * Everything that varies per question besides the question itself. Results
 * and result-derived focus nodes are filled in only when sharing is on; the
 * caller decides, these functions only lay out what they are given.
 */
export type MessageContext = {
  history?: readonly HistoryTurn[];
  /** Older turns left out of `history` to fit the context window. */
  historyOmitted?: number;
  focus?: readonly FocusNode[];
  earlierResults?: readonly EarlierResult[];
  result?: { text: string; outdated?: true } | null;
  /**
   * With sharing off: labels of the results the user could send ("Result 2:
   * Page Rank (algorithm)"). Never their contents.
   */
  availableResults?: readonly string[];
  /** Worked queries picked for this question's pattern; see query-patterns. */
  relevantExamples?: string | null;
  /** An explanation of an earlier draft the user is following up on. */
  explanation?: string | null;
};

/**
 * The first entry is the main node: the first one named in the latest turn
 * (the top of a ranking, the start of a path). A singular "it" means that
 * one; without the distinction a model asked for "its neighbours" after
 * "the top two" queried both.
 */
export function focusSection(focus: readonly FocusNode[] = []) {
  if (focus.length === 0) return null;
  const label = (node: FocusNode) =>
    `${oneLine(node.name)} (${oneLine(node.table)})`;
  const [main, ...others] = focus;
  return section(
    "focus",
    [
      `main: ${label(main)}`,
      ...(others.length
        ? [`also discussed: ${others.map(label).join(", ")}`]
        : []),
    ].join("\n")
  );
}

export function earlierResultsSection(results: readonly EarlierResult[] = []) {
  if (results.length === 0) return null;
  return section(
    "earlier_results",
    results
      .map(
        (result) =>
          `- ${oneLine(result.label)}\n${result.outdated ? `${OUTDATED_LINE}\n` : ""}${escapeSection(result.brief).trim()}`
      )
      .join("\n\n")
  );
}

/** The result currently shown in the app, as summarised for the model. */
/**
 * What a `read_result` call returned, sent as the next user message. The
 * call itself is echoed as the assistant message before it, as plain text,
 * so every provider can carry it without native tool-result support.
 */
export function readCallMessage(request: object): string {
  return `read_result ${JSON.stringify(request)}`;
}

/**
 * What answering this question has used so far, shown to the model after a
 * read and on a repair (format v15): the model sees its budget and decides
 * what is worth another call.
 */
export type Meter = {
  /** Model calls made for this question so far. */
  calls: number;
  /** Summed over those calls; null when the provider reported none. */
  inputTokens: number | null;
  outputTokens: number | null;
  /** Provider time of those calls. */
  seconds: number;
  reads?: { left: number; of: number };
  /** Corrections still allowed after the one being asked for. */
  repairsLeft?: number;
};

const count = (n: number) => n.toLocaleString("en-US");

export function meterText(meter: Meter): string {
  const tokens =
    meter.inputTokens === null && meter.outputTokens === null
      ? ""
      : `, ${count(meter.inputTokens ?? 0)} input and ${count(meter.outputTokens ?? 0)} output tokens`;
  return [
    `This question so far: ${meter.calls} model call${meter.calls === 1 ? "" : "s"}${tokens}, ${meter.seconds.toFixed(1)} s.`,
    meter.reads
      ? `Reads left: ${meter.reads.left} of ${meter.reads.of}.`
      : null,
    meter.repairsLeft === undefined
      ? null
      : `Corrections left after this one: ${meter.repairsLeft}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function readResultMessage(
  text: string,
  readsLeft: number,
  meter?: Meter
): string {
  return [
    section("read_result", escapeSection(text)),
    meter ? section("budget", meterText(meter)) : null,
    section(
      "task",
      readsLeft > 0
        ? "Answer the <question> above with one tool call. Call read_result again only if you still need entries that are missing."
        : "No more reads are allowed for this question. Answer the <question> above now with one tool call, using what you have."
    ),
  ]
    .filter((part): part is string => part !== null)
    .join("\n\n");
}

export function resultSection(
  result: { text: string; outdated?: true } | null | undefined
) {
  if (!result) return null;
  const text = escapeSection(result.text);
  return section(
    "latest_result",
    result.outdated ? `${OUTDATED_LINE}\n${text}` : text
  );
}

export function questionMessage(
  question: string,
  context: MessageContext = {}
): string {
  return [
    conversationSection(context.history ?? [], context.historyOmitted),
    focusSection(context.focus),
    earlierResultsSection(context.earlierResults),
    resultSection(context.result),
    context.availableResults?.length
      ? section(
          "available_results",
          context.availableResults
            .map((label) => `- ${oneLine(label)}`)
            .join("\n")
        )
      : null,
    context.relevantExamples
      ? section("relevant_examples", context.relevantExamples)
      : null,
    context.explanation
      ? section("explanation", escapeSection(context.explanation))
      : null,
    section("question", escapeSection(question)),
  ]
    .filter((part): part is string => part !== null)
    .join("\n\n");
}

export function repairMessage(
  question: string,
  draft: string,
  error: string,
  context: MessageContext = {},
  meter?: Meter
): string {
  return [
    questionMessage(question, context),
    section("previous_draft", escapeSection(draft)),
    section("problem", escapeSection(error)),
    meter ? section("budget", meterText(meter)) : null,
    section(
      "task",
      "The previous draft was rejected for the reason above. Call draft_cypher again with a corrected query."
    ),
  ]
    .filter((part): part is string => part !== null)
    .join("\n\n");
}

/** A tool call echoed as the assistant message before a follow-up. */
export function toolCallMessage(name: string, input: unknown): string {
  return `${name} ${JSON.stringify(input ?? {})}`;
}

/**
 * Sent when the local routing check finds that the chosen tool likely has a
 * better fit (see routing-check.ts). The model may keep its choice.
 */
export function routingCheckMessage(note: string): string {
  return [
    section("routing_check", escapeSection(note)),
    section(
      "task",
      "Answer the <question> above with one tool call, taking this check into account."
    ),
  ].join("\n\n");
}

/** A follow-up that only restates what to do. */
export function taskMessage(text: string): string {
  return section("task", text);
}
