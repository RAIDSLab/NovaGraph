/**
 * The one place that decides how text is laid out for the model. Every
 * request has the same shape:
 *
 *   system[0]  rules pack (stable; the cache boundary)
 *   system[1]  <workspace> … </workspace>
 *              <graph_schema> … </graph_schema>     (only when queries are on)
 *              <query_examples> … </query_examples> (same; built from this schema)
 *   user       <conversation> … </conversation>    (recent turns, if any)
 *              <focus> … </focus>                  (nodes the conversation is about)
 *              <earlier_results> … </earlier_results> (results only)
 *              <latest_result> … </latest_result>  (results only)
 *              <relevant_examples> … </relevant_examples> (queries closest to this question)
 *              <question> … </question>
 *              plus <previous_draft> / <kuzu_error> / <task> on a repair
 *
 * The rules pack describes these tags to the model, so change both together
 * and bump PROMPT_FORMAT_VERSION.
 */

export const PROMPT_FORMAT_VERSION = 5;

const TAGS = [
  "workspace",
  "conversation",
  "latest_result",
  "earlier_results",
  "focus",
  "query_examples",
  "relevant_examples",
  "graph_schema",
  "question",
  "previous_draft",
  "kuzu_error",
  "task",
  "read_result",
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

/** One earlier turn: what the user said and what the assistant did. */
export type HistoryTurn = { question: string; summary: string };

/** How many earlier turns are sent. Older ones are dropped. */
export const HISTORY_TURNS = 3;

const oneLine = (text: string) =>
  escapeSection(text).replace(/\s+/g, " ").trim();

export function conversationSection(
  history: readonly HistoryTurn[]
): string | null {
  const turns = history.slice(-HISTORY_TURNS);
  if (turns.length === 0) return null;
  return section(
    "conversation",
    turns
      .map(
        (turn) =>
          `user: ${oneLine(turn.question)}\nassistant: ${oneLine(turn.summary)}`
      )
      .join("\n\n")
  );
}

/** A node the conversation is about, as `name (table)`. */
export type FocusNode = { name: string; table: string };

/** An earlier result, cut to its first lines. */
export type EarlierResult = { label: string; brief: string };

/**
 * Everything that varies per question besides the question itself. Results
 * and result-derived focus nodes are filled in only when sharing is on; the
 * caller decides, these functions only lay out what they are given.
 */
export type MessageContext = {
  history?: readonly HistoryTurn[];
  focus?: readonly FocusNode[];
  earlierResults?: readonly EarlierResult[];
  result?: { text: string } | null;
  /** Worked queries picked for this question's pattern; see query-patterns. */
  relevantExamples?: string | null;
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
          `- ${oneLine(result.label)}\n${escapeSection(result.brief).trim()}`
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

export function readResultMessage(text: string, readsLeft: number): string {
  return [
    section("read_result", escapeSection(text)),
    section(
      "task",
      readsLeft > 0
        ? "Answer the <question> above with one tool call. Call read_result again only if you still need entries that are missing."
        : "No more reads are allowed for this question. Answer the <question> above now with one tool call, using what you have."
    ),
  ].join("\n\n");
}

export function resultSection(result: { text: string } | null | undefined) {
  return result ? section("latest_result", escapeSection(result.text)) : null;
}

export function questionMessage(
  question: string,
  context: MessageContext = {}
): string {
  return [
    conversationSection(context.history ?? []),
    focusSection(context.focus),
    earlierResultsSection(context.earlierResults),
    resultSection(context.result),
    context.relevantExamples
      ? section("relevant_examples", context.relevantExamples)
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
  context: MessageContext = {}
): string {
  return [
    questionMessage(question, context),
    section("previous_draft", escapeSection(draft)),
    section("kuzu_error", escapeSection(error)),
    section(
      "task",
      "The previous draft was rejected for the reason above. Call draft_cypher again with a corrected query."
    ),
  ].join("\n\n");
}
