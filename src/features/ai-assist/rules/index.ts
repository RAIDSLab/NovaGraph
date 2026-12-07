import baseCompact from "./base-compact.md?raw";
import baseDescriptive from "./base-descriptive.md?raw";
import base from "./base.md?raw";
import cypher from "./cypher.md?raw";

/**
 * Bump when the wording changes in a way that could change behaviour, and
 * re-run the evaluation sets in dev/ai-eval.
 */
export const RULES_VERSION = 39;

export const RULES = { base, baseCompact, baseDescriptive, cypher };

/**
 * How the rules are written (rules v38):
 * - "full": the complete rules, for cloud models.
 * - "compact": the short rules, for small local models with little context.
 * - "descriptive": a description of the app and its tools with no strategy
 *   (no decision order, no routing rules), for strong models that may do
 *   better with less prescribed. Evaluated per model tier.
 */
export type PromptStyle = "full" | "compact" | "descriptive";

export const PROMPT_STYLES: readonly PromptStyle[] = [
  "full",
  "compact",
  "descriptive",
];

/**
 * Lines that end with this marker state a rule the app's own checks enforce
 * (cypher-guard, cypher-structure), each with a message that names the fix.
 * The full and descriptive prompts leave them out and let a rejected draft's
 * problem teach the model; the compact prompt keeps them, since small models
 * repair poorly (rules v38).
 */
const CHECKED = / ?<!-- checked -->$/;

/** The rules for a style, with or without the checked lines. */
export function rulesFor(text: string, style: PromptStyle): string {
  const lines = text.split("\n");
  return (
    style === "compact"
      ? lines.map((line) => line.replace(CHECKED, ""))
      : lines.filter((line) => !CHECKED.test(line))
  )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

/**
 * Sent right after the base rules (not after the Cypher rules, where it was
 * the last rule read and pulled built-in questions towards custom code).
 * It no longer describes custom work as "iteration" or "a score per node
 * from a formula", which is what the built-in centralities do (rules v24).
 * An explicit request for code comes first, here, in the base rules and in
 * the tool description alike (rules v33). The fixed-point example no
 * longer quotes an evaluation question (rules v34).
 */
export const CUSTOM_ALGORITHM_ROUTING =
  "When the question asks for code itself (write or implement an algorithm, give the code), call `draft_algorithm`, even if a built-in or a query would compute the answer: neither gives the user code. Otherwise `draft_algorithm` (a custom algorithm written for this question) is the last resort. Before calling it, check the `run_*` algorithms: importance and centrality scores, communities, components, k-cores, traversals, shortest paths and similarity are already there, also when the question describes the computation instead of naming it. Then check whether one plain query computes it: counts, sums and degrees of named nodes or one relationship table, filters, hop distances and paths the question limits to 10 hops are queries, and so is anything that needs a property other than the edge weight. Call `draft_algorithm` only when the question asks for a variant no built-in offers (its own rule for spreading, stopping or tie-breaking, a different output) or a computation none of them performs, and that computation carries state from step to step (rounds, a fixed point, greedy choices, optimisation, randomness, paths or reachability with no hop limit that no built-in computes), which no plain query does. Give what to compute (name, output, task); the code is written in a separate step. In reason, name the closest built-in algorithm or query and what it lacks.";

/**
 * With several relationship tables: a custom algorithm sees no table names,
 * so it runs on the tables the model names in `edge_tables` (rules v29).
 */
export const CUSTOM_ALGORITHM_TABLES =
  "When you call `draft_algorithm`, name in `edge_tables` the relationship tables whose edges the computation follows, only those the question is about. The algorithm runs on those edges and the nodes of their tables; it cannot tell tables apart and reads no property except `weight`.";

/**
 * The request_result rules: a line in the tool list and a line saying when to
 * use it. Used only when results can be requested (sharing off, results on
 * offer), together with the tool; the rule line then takes the place of the
 * base rules' "sharing is off → cannot_do" line.
 *
 * Evaluated variants (2026-11-21, qwen3.5 4B/9B): always in the base rules,
 * 4B routed more path questions to Cypher (39/45 with the query tool, 43/45
 * without these lines). Appended after the base rules, or only replacing the
 * cannot_do line, 9B hardly used the tool (3/10, 1/10). Both lines in place,
 * only when results can be requested, keeps both.
 */
export const REQUEST_RESULT_RULES = {
  compact: {
    tool: "- `request_result` (only if `<available_results>` is present): ask the user to send one result; they decide.",
    rule: 'If answering needs a result\'s contents but results_shared is no, call request_result with that result\'s number from `<available_results>` (else the newest) and a reason. Do not rerun an algorithm for this and do not ask which result: "this result" means the one marked on screen. With no `<available_results>`, reply_to_user kind "cannot_do": there is no result yet.',
  },
  full: {
    tool: "- `request_result`, only when `<available_results>` is present: ask the user to send one of those results.",
    rule: '- If answering needs a result\'s contents but `results_shared` is no, call `request_result` with the number of the result from `<available_results>` (the one the question is about, else the newest) and a `reason` saying what you need from it. The user decides whether to send it; if they do, the same question comes back with the result in `<latest_result>`. Do not rerun an algorithm to get the answer, and do not ask which result is meant: "this result" or "the current result" is the one marked on screen. Use it the same way for a step that builds on an earlier result ("the top three of that ranking"). If there is no `<available_results>`, call `reply_to_user` with `kind: "cannot_do"` and say that there is no result to look at yet.',
  },
};

/** The base rules' line for a result question while sharing is off. */
const SHARING_OFF_LINE = /^.*results_shared.? is no.*"cannot_do".*$/m;
/** The tool list entry the request_result entry goes before. */
const PLAN_TOOL_LINE = /^- `propose_plan`/m;

/** The base rules with the request_result lines in place. */
export function withRequestResult(base: string, compact: boolean): string {
  if (!SHARING_OFF_LINE.test(base) || !PLAN_TOOL_LINE.test(base)) {
    throw new Error(
      "The base rules have changed: no place for request_result."
    );
  }
  const text = compact
    ? REQUEST_RESULT_RULES.compact
    : REQUEST_RESULT_RULES.full;
  return base
    .replace(SHARING_OFF_LINE, () => text.rule)
    .replace(PLAN_TOOL_LINE, (line) => `${text.tool}\n${line}`);
}

/**
 * Added when the user turned plan mode on: the answer is a plan for the
 * user to approve (or a question back), never an action.
 */
export const PLAN_MODE_RULES =
  'Plan mode is on. Do not carry anything out now: answer with `propose_plan`, listing the steps that answer the question (1 to 6). After the user approves the plan, the app carries the steps out in order: built-in algorithms and queries run by themselves, a custom algorithm waits for the user to review its code, and each later step sees the results of the steps before it, so a step may refer to them ("the top three nodes of that ranking"). Make each step one action: one algorithm (built-in, or custom when offered and nothing else fits, with step kind "algorithm"), one query or one explanation, chosen by the rules above. End with an `explain` step when the answer combines earlier results or needs them interpreted. Use `reply_to_user` only to ask about something unclear (kind "clarify") or when the question cannot be done here (kind "cannot_do"). When the request starts with "Revise the plan", start from the last plan in the earlier turns and change what the user asks.';

export const CUSTOM_RESULT_GUIDANCE =
  'When a shared result has "verified": false, say in the explanation summary that it came from an unverified custom algorithm. If its source is "ai", it was written by AI assist; if "manual", it was written in the Code tab. Treat the numbers as that algorithm\'s output.';

/**
 * Added only when a result sent or offered with the question is outdated
 * (the graph was edited after it was computed), so questions about an
 * unedited graph read the same rules as before.
 */
export const OUTDATED_RESULT_GUIDANCE =
  'A result marked `outdated: yes` (or "outdated" in `<available_results>`) was computed before the graph was last edited: nodes, edges or properties were added, changed or deleted since, so its numbers describe the graph as it was. When the question is about the graph as it is now ("now", "after the change", or anything that result would answer), do not answer from it with `explain_result`, `read_result` or `request_result`: propose the action that computes it again (the same algorithm or query, or whatever the question now needs), and say in `reason` that the graph has changed since that result. Use an outdated result only when the user asks about that earlier result itself (to explain it, or to compare it with a new one), and then say in the summary that it was computed before the graph was edited.';
