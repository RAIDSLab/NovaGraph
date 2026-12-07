/**
 * Read patterns on an undirected graph ignore arrows.
 *
 * An undirected graph stores each edge once, in one physical direction, so a
 * directed read pattern finds the edge from one endpoint only. This rewrite
 * drops the arrowheads of relationship patterns in reading clauses
 * (`MATCH`, `OPTIONAL MATCH`, `WHERE`, `WITH`, `RETURN`, subqueries, …):
 *
 *   (a)-[r:R]->(b)   (a)<-[r:R]-(b)   (a)-->(b)   (a)<--(b)
 *     → (a)-[r:R]-(b)                   → (a)--(b)
 *
 * Patterns in `CREATE` and `MERGE` keep their arrow: Kùzu needs a direction
 * to store an edge, and the stored direction does not change what reads
 * find. String literals, backtick-quoted names and comments are left alone.
 *
 * Note for counting: an undirected pattern whose endpoints are both unbound
 * matches every edge twice, once per orientation, as in any Cypher engine.
 * `count(DISTINCT r)` counts edges.
 */

/** Clause keywords whose patterns are written, not read. */
const WRITE_CLAUSES = new Set(["CREATE", "MERGE"]);

/** Keywords that start a clause whose patterns (if any) are read. */
const READ_CLAUSES = new Set([
  "MATCH",
  "OPTIONAL",
  "WHERE",
  "WITH",
  "RETURN",
  "UNWIND",
  "CALL",
  "SET",
  "DELETE",
  "DETACH",
  "REMOVE",
  "UNION",
  "ORDER",
  "SKIP",
  "LIMIT",
  "LOAD",
  "COPY",
  "EXPLAIN",
  "PROFILE",
]);

const FILLER = "\u0000";

/**
 * The query with string literals, backtick-quoted names and comments
 * replaced by a filler of the same length, so positions still line up.
 */
function maskOpaqueText(query: string): string {
  const out = query.split("");
  let i = 0;
  const fill = (from: number, to: number) => {
    for (let k = from; k < to && k < out.length; k++) out[k] = FILLER;
  };
  while (i < query.length) {
    const ch = query[i];
    const next = query[i + 1];
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < query.length && query[j] !== ch) {
        j += query[j] === "\\" ? 2 : 1;
      }
      fill(i, j + 1);
      i = j + 1;
    } else if (ch === "`") {
      let j = i + 1;
      // A doubled backtick escapes a backtick inside the name.
      while (j < query.length && !(query[j] === "`" && query[j + 1] !== "`")) {
        j += query[j] === "`" ? 2 : 1;
      }
      fill(i, j + 1);
      i = j + 1;
    } else if (ch === "/" && next === "/") {
      let j = i;
      while (j < query.length && query[j] !== "\n") j++;
      fill(i, j);
      i = j;
    } else if (ch === "/" && next === "*") {
      const end = query.indexOf("*/", i + 2);
      const j = end === -1 ? query.length : end + 2;
      fill(i, j);
      i = j;
    } else {
      i++;
    }
  }
  return out.join("");
}

const isWordChar = (ch: string | undefined) =>
  ch !== undefined && /[A-Za-z0-9_]/.test(ch);

function skipSpace(text: string, i: number): number {
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

/** Index of the `]` closing the `[` at `open`, or -1. */
function closingBracket(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "[") depth++;
    else if (text[i] === "]" && --depth === 0) return i;
  }
  return -1;
}

/**
 * Arrowhead positions of the relationship pattern that starts right after
 * the node pattern closing at `close`, or null when none starts there.
 */
function arrowheadsAfter(text: string, close: number): number[] | null {
  let i = skipSpace(text, close + 1);
  const heads: number[] = [];
  if (text[i] === "<" && text[i + 1] === "-") {
    heads.push(i);
    i += 1;
  }
  if (text[i] !== "-") return null;

  let dashEnd: number;
  const bracket = skipSpace(text, i + 1);
  if (text[bracket] === "[") {
    const end = closingBracket(text, bracket);
    if (end === -1) return null;
    dashEnd = skipSpace(text, end + 1);
    if (text[dashEnd] !== "-") return null;
  } else if (text[i + 1] === "-") {
    dashEnd = i + 1;
  } else {
    return null;
  }

  let after = dashEnd + 1;
  if (text[after] === ">") {
    heads.push(after);
    after += 1;
  }
  return text[skipSpace(text, after)] === "(" ? heads : null;
}

/** Drop arrowheads from relationship patterns in reading clauses. */
export function readPatternsAsUndirected(query: string): string {
  const masked = maskOpaqueText(query);
  const drop = new Set<number>();
  const modes: boolean[] = [];
  let reading = true;

  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === "{") {
      modes.push(reading);
    } else if (ch === "}") {
      reading = modes.pop() ?? reading;
    } else if (
      /[A-Za-z]/.test(ch) &&
      !isWordChar(masked[i - 1]) &&
      masked[i - 1] !== "." &&
      masked[i - 1] !== "$"
    ) {
      let end = i;
      while (isWordChar(masked[end])) end++;
      const word = masked.slice(i, end).toUpperCase();
      if (WRITE_CLAUSES.has(word)) reading = false;
      else if (READ_CLAUSES.has(word)) reading = true;
      i = end - 1;
    } else if (ch === ")" && reading) {
      for (const head of arrowheadsAfter(masked, i) ?? []) drop.add(head);
    }
  }

  if (drop.size === 0) return query;
  let out = "";
  for (let i = 0; i < query.length; i++) {
    if (!drop.has(i)) out += query[i];
  }
  return out;
}
