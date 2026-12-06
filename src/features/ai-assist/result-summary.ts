import {
  createAlgorithmReader,
  createRowReader,
  rankedOrder,
  readableParts,
  type ResultReader,
  type SortedLists,
} from "./result-reader";

import {
  parseQueryRows,
  stringifyQueryValue,
  type ClassifiedCell,
} from "~/features/visualizer/queries/parse-query-rows";

/**
 * A result in the form it is sent to the model: plain text, bounded in size.
 * Building it is the moment graph data can leave the browser, so everything
 * that reaches a prompt goes through here and nothing else does.
 */
export type ResultSummary = {
  kind: "algorithm" | "query";
  /** "Page Rank (Damping 0.85)", or the query text. */
  title: string;
  /**
   * What produced it, without parameters or query text, which can name
   * nodes: "Page Rank". Safe to show the model when sharing is off.
   */
  name: string;
  text: string;
  /** True when lists were cut to fit. */
  shortened: boolean;
  /** The result came from a generated custom algorithm. */
  unverified?: true;
  /**
   * The graph was edited after the result was computed. Set on the copy sent
   * with a question, never on the kept card: it depends on when it is asked.
   */
  outdated?: true;
  /**
   * Reads the parts the card leaves out (`read_result`). Present when the
   * card is shortened; holds the result's lists, so only recent results keep
   * one.
   */
  read?: ResultReader;
};

/**
 * Upper bound on the card sent with every question: about 700 tokens, the
 * same for a 60-node graph and a 500,000-node one. Exact counts and spreads
 * are in it; anything else is read on demand.
 */
export const MAX_RESULT_CHARS = 2500;

const ITEM_LIMITS = [10, 5, 3] as const;
const NESTED_LIMIT = 5;
const MAX_STRING = 200;
const QUERY_ROW_LIMITS = [10, 5, 3] as const;

/** How the card tells the model what else it can read. */
function readHint(parts: { name: string; size: number }[]): string {
  return `More: call read_result to get entries by position (from, to) or to find named nodes (nodes) in ${parts
    .map((part) => `${part.name} (${part.size})`)
    .join(", ")}.`;
}

/** Keys that hold per-node arrays for rendering, not results to read. */
const SKIP_KEYS = new Set([
  // DFS tree links: only the tree view reads them; subtrees carry the content.
  "treeNodes",
  "treeParents",
  "scores",
  "membership",
  "colorMap",
  "sizeMap",
  "nodeColor",
  "nodeSize",
  "shownCount",
  "truncated",
]);

const SCORE_KEYS = [
  "centrality",
  "value",
  "probability",
  "similarity",
  "size",
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The numeric key a list of records is ranked by, if it has one. */
function rankKey(items: unknown[]): string | null {
  const first = items.find(isRecord);
  if (!first) return null;
  for (const key of SCORE_KEYS) {
    const value = first[key];
    if (typeof value === "number") return key;
    if (typeof value === "string" && value.trim() && !isNaN(Number(value))) {
      return key;
    }
  }
  return null;
}

const round = (value: number) =>
  Number.isInteger(value) ? value : Number(value.toPrecision(4));

type Budget = { limit: number; shortened: boolean; sorted: SortedLists };

function compact(value: unknown, budget: Budget, depth: number): unknown {
  if (ArrayBuffer.isView(value)) return undefined;
  if (typeof value === "bigint") return String(value);
  if (typeof value === "number") return round(value);
  if (typeof value === "string") {
    if (value.length <= MAX_STRING) return value;
    budget.shortened = true;
    return `${value.slice(0, MAX_STRING)}…`;
  }
  if (Array.isArray(value)) {
    const key = rankKey(value);
    // Ranked lists are sent highest first, so a cut keeps what matters.
    const ordered = rankedOrder(value, budget.sorted);
    const limit = depth === 0 ? budget.limit : NESTED_LIMIT;
    const kept = ordered
      .slice(0, limit)
      .map((item) => compact(item, budget, depth + 1));
    if (ordered.length > limit) {
      budget.shortened = true;
      // State the total: a small model adding "10 shown + 2 more" in its
      // head is how "12 neighbours" became "11".
      kept.push(
        `… ${ordered.length - limit} more, ${ordered.length} in total${key ? ` (sorted by ${key}, highest first)` : ""}`
      );
    }
    return kept;
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      if (SKIP_KEYS.has(key)) continue;
      const compacted = compact(
        inner,
        budget,
        Array.isArray(inner) ? depth : depth + 1
      );
      if (compacted !== undefined) out[key] = compacted;
    }
    return out;
  }
  return value;
}

const MAX_SIZES_LISTED = 30;

/**
 * Sizes of the lists inside each entry of a list of records, in order: the
 * nodes per BFS layer, members per community, steps per path. These are the
 * numbers a cut listing hides and a model is asked about.
 */
function nestedSizes(key: string, value: unknown[]): string[] {
  const records = value.filter(isRecord);
  if (records.length === 0) return [];
  const lines: string[] = [];
  for (const field of Object.keys(records[0])) {
    if (SKIP_KEYS.has(field) || !Array.isArray(records[0][field])) continue;
    const sizes = records.map((record) =>
      Array.isArray(record[field]) ? (record[field] as unknown[]).length : 0
    );
    const listed = sizes.slice(0, MAX_SIZES_LISTED).join(", ");
    const more =
      sizes.length > MAX_SIZES_LISTED
        ? `, … (${sizes.length - MAX_SIZES_LISTED} more)`
        : "";
    const total = sizes.reduce((a, b) => a + b, 0);
    lines.push(
      `${key}: ${records.length} entries; ${field} sizes in order: ${listed}${more} (${total} in total)`
    );
  }
  return lines;
}

/**
 * Exact counts and spreads computed from the full result before anything is
 * cut, so the model never has to count a shortened list.
 */
function statistics(data: Record<string, unknown>): string[] {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (!Array.isArray(value) || value.length === 0) continue;
    const sizes = nestedSizes(key, value);
    lines.push(...sizes);
    const scoreKey = rankKey(value);
    if (!scoreKey) {
      if (sizes.length === 0) lines.push(`${key}: ${value.length} entries`);
      continue;
    }
    const numbers = value
      .map((item) => Number((item as Record<string, unknown>)[scoreKey]))
      .filter(Number.isFinite);
    if (numbers.length === 0) continue;
    // A loop, not Math.min(...numbers): spreading 500,000 values overflows the stack.
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const n of numbers) {
      if (n < min) min = n;
      if (n > max) max = n;
      sum += n;
    }
    const mean = sum / numbers.length;
    lines.push(
      `${key}: ${numbers.length} items, ${scoreKey} min ${round(min)}, max ${round(max)}, mean ${round(mean)}`
    );
  }
  const total = data.totalCount;
  if (typeof total === "number")
    lines.push(`total items before display cap: ${total}`);
  return lines;
}

export function summarizeAlgorithmResult(
  title: string,
  paramLabel: string,
  data: unknown
): ResultSummary {
  const record = isRecord(data) ? data : { value: data };
  const heading = paramLabel ? `${title} (${paramLabel})` : title;
  // Shared by every attempt below and by the reader: each list is sorted
  // once, and the statistics do not depend on the item limit.
  const sorted: SortedLists = new WeakMap();
  const stats = statistics(record);
  for (const limit of ITEM_LIMITS) {
    const budget: Budget = { limit, shortened: false, sorted };
    const body = JSON.stringify(compact(record, budget, 0));
    const draft = [
      `Algorithm: ${heading}`,
      ...(stats.length
        ? ["Summary:", ...stats.map((line) => `- ${line}`)]
        : []),
      "Output:",
      body,
    ].join("\n");
    if (draft.length <= MAX_RESULT_CHARS || limit === ITEM_LIMITS.at(-1)) {
      const shortened = budget.shortened || draft.length > MAX_RESULT_CHARS;
      const read = shortened ? createAlgorithmReader(record, sorted) : null;
      const hint = read
        ? readHint(
            readableParts(record, sorted).map((part) => ({
              name: part.name,
              size: part.entries.length,
            }))
          )
        : null;
      const room = MAX_RESULT_CHARS - (hint ? hint.length + 1 : 0);
      const text = [draft.slice(0, room), ...(hint ? [hint] : [])].join("\n");
      return {
        kind: "algorithm",
        title: heading,
        name: title,
        text,
        shortened,
        ...(isRecord(record.custom) && record.custom.verified === false
          ? { unverified: true as const }
          : {}),
        ...(read ? { read } : {}),
      };
    }
  }
  throw new Error("unreachable");
}

function cellText(cell: ClassifiedCell): string {
  switch (cell.kind) {
    case "node":
      return `(${cell.label} ${stringifyQueryValue(cell.raw)})`;
    case "edge":
      return `[${cell.relLabel} ${stringifyQueryValue(cell.raw)}]`;
    case "scalar":
      return stringifyQueryValue(cell.value);
    // Paths and node lists read as before: their raw value.
    case "nodes":
    case "json":
      return stringifyQueryValue(cell.value);
  }
}

/** Node and edge cells carry Kuzu internals the model does not need. */
const INTERNAL_KEYS = /"_(id|src|dst|label)":("[^"]*"|\{[^}]*\}),?/g;

export function summarizeQueryResult(
  query: string,
  queryData: {
    success?: boolean;
    successQueries?: {
      objects?: unknown[];
      totalCount?: number;
      truncated?: boolean;
    }[];
    failedQueries?: { message?: string }[];
  }
): ResultSummary {
  const title = query.trim().slice(0, MAX_STRING) || "query";
  const failed = (queryData.failedQueries ?? [])
    .map((f) => f.message)
    .filter((m): m is string => typeof m === "string");
  const last = queryData.successQueries?.at(-1);
  const objects = Array.isArray(last?.objects) ? last.objects : [];
  const parsed = parseQueryRows(objects);
  const total = last?.totalCount ?? objects.length;

  const lines = parsed.rows.map((row) =>
    parsed.columns
      .map((column) =>
        cellText(row[column]).replace(INTERNAL_KEYS, "").slice(0, MAX_STRING)
      )
      .join(" | ")
  );
  for (const limit of QUERY_ROW_LIMITS) {
    const rows = lines.slice(0, limit);
    const text = [
      `Query: ${title}`,
      ...(failed.length ? [`Errors: ${failed.join("; ")}`] : []),
      `Rows: ${total}${parsed.rows.length < total || last?.truncated ? " (only the first rows were returned)" : ""}`,
      ...(parsed.columns.length
        ? [`Columns: ${parsed.columns.join(" | ")}`]
        : []),
      ...rows,
      ...(parsed.rows.length > limit
        ? [`… ${parsed.rows.length - limit} more rows`]
        : []),
    ].join("\n");
    if (text.length <= MAX_RESULT_CHARS || limit === QUERY_ROW_LIMITS.at(-1)) {
      const shortened =
        parsed.rows.length > limit || text.length > MAX_RESULT_CHARS;
      const read = shortened ? createRowReader(lines) : null;
      const hint = read
        ? readHint([{ name: "rows", size: lines.length }])
        : null;
      const room = MAX_RESULT_CHARS - (hint ? hint.length + 1 : 0);
      return {
        kind: "query",
        title,
        name: "Query",
        text: [text.slice(0, room), ...(hint ? [hint] : [])].join("\n"),
        shortened,
        ...(read ? { read } : {}),
      };
    }
  }
  throw new Error("unreachable");
}
