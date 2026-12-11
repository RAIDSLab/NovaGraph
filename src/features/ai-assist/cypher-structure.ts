/**
 * Structural mistakes a small model makes in Kuzu Cypher, found from the
 * query text before Kuzu sees it. Kuzu reports most of them as "Invalid
 * input … offset N" or with a misleading binder message ("Variable n is not
 * in scope" for `RETURN DISTINCT n.name AS x ORDER BY n.name`), which the
 * model then fixes in the wrong place. Each problem here names the exact
 * text and its fix.
 *
 * Every check works on text with strings, comments and quoted identifiers
 * already blanked out, so a value like 'a)-(b' cannot trigger one.
 */

import { maskStringsAndCommentsKeepingLength } from "~/features/visualizer/queries/cypher-text";

export type RelationshipPair = { name: string; from: string; to: string };

export type StructureSchema = {
  /** FROM/TO pairs of each relationship table, for the direction check. */
  relPairs?: readonly RelationshipPair[];
  /** On an undirected graph the app ignores arrows, so direction is not checked. */
  directed?: boolean;
  /**
   * Property names of each node and relationship table, for the check that
   * a variable bound to a table only reads properties that table has.
   */
  properties?: Readonly<Record<string, readonly string[]>>;
};

type Clause = { keyword: string; index: number; end: number };

const CLAUSE =
  /\b(OPTIONAL\s+MATCH|MATCH|WHERE|WITH|UNWIND|RETURN|ORDER\s+BY|SKIP|LIMIT|UNION(?:\s+ALL)?)\b/gi;

/**
 * Nesting depth at each position. Keywords inside braces (subqueries),
 * parentheses (a WHERE written inside a node pattern) or square brackets
 * (list comprehensions) are not top-level clauses.
 */
function braceDepths(text: string): number[] {
  const depths = new Array<number>(text.length);
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{" || c === "(" || c === "[") depth++;
    depths[i] = depth;
    if (c === "}" || c === ")" || c === "]") depth = Math.max(0, depth - 1);
  }
  return depths;
}

/** Top-level clause keywords in order. `STARTS WITH` / `ENDS WITH` are operators, not clauses. */
export function topLevelClauses(cleaned: string): Clause[] {
  const depths = braceDepths(cleaned);
  const clauses: Clause[] = [];
  let match: RegExpExecArray | null;
  CLAUSE.lastIndex = 0;
  while ((match = CLAUSE.exec(cleaned))) {
    if (depths[match.index] > 0) continue;
    const keyword = match[1].toUpperCase().replace(/\s+/g, " ");
    if (
      keyword === "WITH" &&
      /\b(STARTS|ENDS)\s*$/i.test(cleaned.slice(0, match.index))
    ) {
      continue;
    }
    clauses.push({
      keyword,
      index: match.index,
      end: match.index + match[0].length,
    });
  }
  return clauses;
}

const quote = (text: string) => `"${text.trim().replace(/\s+/g, " ")}"`;

/** Splits "a.x AS one, count(b) AS two" at top-level commas. */
function splitItems(text: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) {
      items.push(text.slice(start, i));
      start = i + 1;
    }
  }
  items.push(text.slice(start));
  return items.map((item) => item.trim()).filter(Boolean);
}

/** `RETURN DISTINCT n.name AS node ORDER BY n.name`: only returned columns may be used. */
function distinctOrderProblems(cleaned: string, clauses: Clause[]): string[] {
  const problems: string[] = [];
  clauses.forEach((clause, i) => {
    if (clause.keyword !== "RETURN") return;
    const next = clauses[i + 1];
    if (next?.keyword !== "ORDER BY") return;
    const items = cleaned.slice(clause.end, next.index);
    if (!/^\s*DISTINCT\b/i.test(items)) return;
    const aliases = new Map<string, string>();
    for (const item of splitItems(items.replace(/^\s*DISTINCT\b/i, ""))) {
      const as = /^(.*?)\s+AS\s+([A-Za-z_]\w*)$/i.exec(item);
      if (as) aliases.set(as[1].replace(/\s+/g, "").toLowerCase(), as[2]);
      else aliases.set(item.replace(/\s+/g, "").toLowerCase(), item);
    }
    const orderEnd = clauses[i + 2]?.index ?? cleaned.length;
    const order = cleaned.slice(next.end, orderEnd);
    for (const raw of splitItems(order)) {
      const expr = raw
        .replace(/\s+(ASC|DESC|ASCENDING|DESCENDING)$/i, "")
        .trim();
      const key = expr.replace(/\s+/g, "").toLowerCase();
      if (!/[.(]/.test(expr)) continue; // already a column name or alias
      const alias = aliases.get(key);
      if (alias && alias !== expr) {
        problems.push(
          `After RETURN DISTINCT, ORDER BY can only use the returned columns: change "ORDER BY ${expr}" to "ORDER BY ${alias}".`
        );
      } else if (!alias) {
        problems.push(
          `After RETURN DISTINCT, ORDER BY can only use the returned columns, and ${quote(expr)} is not one of them. Return it as well, or order by a returned column.`
        );
      }
    }
  });
  return problems;
}

/** Clause order: ORDER BY right after WITH/RETURN items, WHERE after MATCH/WITH, a final RETURN. */
function clauseOrderProblems(cleaned: string, clauses: Clause[]): string[] {
  const problems: string[] = [];
  const parts: Clause[][] = [[]];
  for (const clause of clauses) {
    if (clause.keyword.startsWith("UNION")) parts.push([]);
    else parts[parts.length - 1].push(clause);
  }
  parts.forEach((part, p) => {
    if (part.length === 0) return;
    const label = parts.length > 1 ? `Part ${p + 1} of the UNION` : "The query";
    if (!part.some((clause) => clause.keyword === "RETURN")) {
      problems.push(
        `${label} has no RETURN. A query must end with RETURN (then ORDER BY, SKIP, LIMIT): for example "WITH … RETURN role, n ORDER BY n DESC".`
      );
    }
    part.forEach((clause, i) => {
      const previous = part[i - 1]?.keyword;
      if (
        clause.keyword === "ORDER BY" &&
        previous !== "WITH" &&
        previous !== "RETURN"
      ) {
        problems.push(
          previous === "WHERE"
            ? `ORDER BY cannot follow WHERE. Order by the items of a WITH or RETURN: "… RETURN x, n ORDER BY n DESC".`
            : `ORDER BY must come after RETURN (or WITH), not after ${previous ?? "the start"}: the order is MATCH … WHERE … RETURN … ORDER BY … LIMIT.`
        );
      }
      if (
        clause.keyword === "WHERE" &&
        previous !== undefined &&
        !["MATCH", "OPTIONAL MATCH", "WITH"].includes(previous)
      ) {
        problems.push(
          `WHERE cannot follow ${previous}. Put it right after the MATCH (or WITH) it filters: the order is MATCH … WHERE … RETURN … ORDER BY … LIMIT.`
        );
      }
    });
  });
  return problems;
}

const AGGREGATE = /\b(count|collect|sum|avg|min|max)\s*\(/i;

/**
 * `OPTIONAL MATCH … WHERE cond` used as a filter. It keeps the rows where
 * `cond` fails, with nulls, so nothing is filtered. Flagged when the WHERE
 * tests `IS NOT NULL` (the draft wants the match to exist) or when the next
 * WITH/RETURN does not aggregate (the rows are returned as they are). An
 * aggregate such as `count(m)` over an optional match, which keeps the
 * zeros on purpose, is left alone.
 */
function optionalWhereProblems(cleaned: string, clauses: Clause[]): string[] {
  const problems: string[] = [];
  clauses.forEach((clause, i) => {
    const where = clauses[i + 1];
    if (clause.keyword !== "OPTIONAL MATCH" || where?.keyword !== "WHERE") {
      return;
    }
    const condition = cleaned
      .slice(where.end, clauses[i + 2]?.index ?? cleaned.length)
      .trim();
    const k = clauses.findIndex(
      (c, j) => j > i + 1 && (c.keyword === "WITH" || c.keyword === "RETURN")
    );
    const projection =
      k < 0
        ? ""
        : cleaned.slice(
            clauses[k].end,
            clauses[k + 1]?.index ?? cleaned.length
          );
    if (/\bIS\s+NOT\s+NULL\b/i.test(condition) || !AGGREGATE.test(projection)) {
      const shown =
        condition.length > 60 ? `${condition.slice(0, 57)}…` : condition;
      problems.push(
        `"OPTIONAL MATCH … WHERE ${shown.replace(/\s+/g, " ")}" filters nothing: OPTIONAL MATCH keeps every row where the condition fails, with nulls. The condition must hold, so write MATCH instead of OPTIONAL MATCH there.`
      );
    }
  });
  return problems;
}

/** Text of each top-level MATCH pattern, up to the next clause. */
function patternSegments(cleaned: string, clauses: Clause[]): string[] {
  return clauses
    .map((clause, i) =>
      clause.keyword.endsWith("MATCH")
        ? cleaned.slice(clause.end, clauses[i + 1]?.index ?? cleaned.length)
        : null
    )
    .filter((segment): segment is string => segment !== null);
}

type Token =
  | { type: "node"; text: string; variable: string; label: string | null }
  | { type: "rel"; text: string; variable: string; label: string | null }
  | { type: "dash"; text: string }
  | { type: "other"; text: string };

const NODE = /^\(\s*([A-Za-z_]\w*)?\s*(?::\s*([A-Za-z_]\w*))?/;
const REL = /^\[\s*([A-Za-z_]\w*)?\s*(?::\s*([A-Za-z_]\w*))?/;

/** A pattern as a sequence of node, relationship and dash tokens. */
function tokenize(segment: string): Token[] {
  const tokens: Token[] = [];
  const re =
    /\((?:[^()]|\([^()]*\))*\)|\[[^[\]]*\]|<-|->|-|,|=|[^\s()[\]<>,=-]+/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(segment))) {
    const text = match[0];
    if (text.startsWith("(")) {
      const m = NODE.exec(text)!;
      tokens.push({
        type: "node",
        text,
        variable: m[1] ?? "",
        label: m[2] ?? null,
      });
    } else if (text.startsWith("[")) {
      const m = REL.exec(text)!;
      tokens.push({
        type: "rel",
        text,
        variable: m[1] ?? "",
        label: m[2] ?? null,
      });
    } else if (text === "-" || text === "->" || text === "<-") {
      tokens.push({ type: "dash", text });
    } else {
      tokens.push({ type: "other", text });
    }
  }
  return tokens;
}

function patternProblems(
  segments: string[],
  pathVariables: Set<string>,
  schema: StructureSchema
): string[] {
  const problems: string[] = [];
  const pairs = new Map<string, RelationshipPair[]>();
  for (const pair of schema.relPairs ?? []) {
    const key = pair.name.toLowerCase();
    pairs.set(key, [...(pairs.get(key) ?? []), pair]);
  }

  for (const segment of segments) {
    // `-m:Person` written without parentheses.
    for (const m of segment.matchAll(
      /(?:^|[\])])\s*(?:<-|->|-)\s*([A-Za-z_]\w*\s*:\s*[A-Za-z_]\w*)/g
    )) {
      problems.push(
        `"-${m[1].replace(/\s+/g, "")}": a node needs parentheses: -(${m[1].replace(/\s+/g, "")}).`
      );
    }

    const tokens = tokenize(segment);
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (
        token.type === "node" &&
        /^\(\s*[A-Za-z_]\w*\s*:\s*[\w|:]+\s+WHERE\b/i.test(token.text)
      ) {
        problems.push(
          `${quote(token.text)}: Kuzu does not allow WHERE inside a node pattern. Write the node without it and put the condition in a WHERE right after the MATCH.`
        );
      }
      if (token.type === "node" && pathVariables.has(token.variable)) {
        problems.push(
          `"${token.variable}" names both a path (MATCH ${token.variable} = …) and a node ${quote(token.text)}. Give the node another name.`
        );
      }

      // node, dash(es), node: no relationship between them.
      if (token.type === "node") {
        let j = i + 1;
        const dashes: string[] = [];
        while (tokens[j]?.type === "dash") dashes.push(tokens[j++].text);
        const after = tokens[j];
        if (dashes.length > 0 && after?.type === "node") {
          problems.push(
            `${quote(`${token.text}${dashes.join("")}${after.text}`)}: two nodes need a relationship between them, written in square brackets: ${token.text}-[:REL]-${after.text}.`
          );
        }
      }
      // rel, dash(es), rel: no node between them.
      if (token.type === "rel") {
        let j = i + 1;
        const dashes: string[] = [];
        while (tokens[j]?.type === "dash") dashes.push(tokens[j++].text);
        const after = tokens[j];
        if (dashes.length > 0 && after?.type === "rel") {
          problems.push(
            `${quote(`${token.text}${dashes.join("")}${after.text}`)}: two relationships need a node between them: ${token.text}-()-${after.text}. A variable-length relationship such as [:R*1..3] already covers several hops on its own.`
          );
        }
      }

      // (a:A) <- [r:R] -> (b:B): direction against the schema.
      if (schema.directed !== false && token.type === "rel" && token.label) {
        const left = tokens[i - 1]?.type === "dash" ? tokens[i - 1] : null;
        const right = tokens[i + 1]?.type === "dash" ? tokens[i + 1] : null;
        const leftNode = tokens[i - 2];
        const rightNode = tokens[i + 2];
        if (
          left &&
          right &&
          leftNode?.type === "node" &&
          rightNode?.type === "node" &&
          leftNode.label &&
          rightNode.label
        ) {
          const forward = right.text === "->";
          const backward = left.text === "<-";
          if (forward === backward) continue; // undirected, or arrows both ways
          const [from, to] = forward
            ? [leftNode.label, rightNode.label]
            : [rightNode.label, leftNode.label];
          const known = pairs.get(token.label.toLowerCase()) ?? [];
          const fits = (p: RelationshipPair, a: string, b: string) =>
            p.from.toLowerCase() === a.toLowerCase() &&
            p.to.toLowerCase() === b.toLowerCase();
          if (
            known.length > 0 &&
            !known.some((p) => fits(p, from, to)) &&
            known.some((p) => fits(p, to, from))
          ) {
            const pair = known.find((p) => fits(p, to, from))!;
            problems.push(
              `${quote(`${leftNode.text}${left.text}${token.text}${right.text}${rightNode.text}`)} points the wrong way: ${pair.name} goes from ${pair.from} to ${pair.to}, so write (:${pair.from})-[:${pair.name}]->(:${pair.to}), or leave out the arrow. As written it matches nothing.`
            );
          }
        }
      }
    }
  }
  return problems;
}

/**
 * `UNION` used to glue two directions of the same relationship together,
 * instead of one pattern without an arrow. A UNION of different questions
 * is left alone.
 */
function unionProblems(cleaned: string, clauses: Clause[]): string[] {
  const unions = clauses.filter((clause) => clause.keyword.startsWith("UNION"));
  if (unions.length === 0) return [];
  const bounds = [
    0,
    ...unions.flatMap((u) => [u.index, u.end]),
    cleaned.length,
  ];
  const directedLabels: Set<string>[] = [];
  for (let i = 0; i < bounds.length; i += 2) {
    const part = cleaned.slice(bounds[i], bounds[i + 1]);
    const labels = new Set<string>();
    for (const m of part.matchAll(
      /<-\s*\[[^\]]*?:\s*([A-Za-z_]\w*)[^\]]*\]|\[[^\]]*?:\s*([A-Za-z_]\w*)[^\]]*\]\s*->/g
    )) {
      labels.add((m[1] ?? m[2]).toLowerCase());
    }
    directedLabels.push(labels);
  }
  const repeated = directedLabels.some((labels, i) =>
    [...labels].some((label) =>
      directedLabels.some((other, j) => j !== i && other.has(label))
    )
  );
  const problems: string[] = [];
  if (repeated) {
    problems.push(
      `UNION is not needed for "either direction": use one MATCH with a pattern without an arrow, (a)-[:R]-(b), and a single RETURN.`
    );
  }
  if (tablePerPart(cleaned, clauses, bounds)) {
    problems.push(
      `UNION is not needed to cover several relationship tables: the parts match the same pattern with a different table each. Leave the table out, (a)-[r]-(b), which matches every relationship table, and use one MATCH and a single RETURN.`
    );
  }
  return problems;
}

/**
 * The MATCH patterns of every UNION part are the same once tables, arrows
 * and variable names are set aside, and the parts use different
 * relationship tables: the UNION only lists the tables one by one.
 */
function tablePerPart(
  cleaned: string,
  clauses: Clause[],
  bounds: number[]
): boolean {
  const skeletons: string[] = [];
  const tables: string[] = [];
  for (let i = 0; i < bounds.length; i += 2) {
    const [start, end] = [bounds[i], bounds[i + 1]];
    const inPart = clauses.filter((c) => c.index >= start && c.index < end);
    const segments = inPart
      .map((clause, k) =>
        clause.keyword.endsWith("MATCH")
          ? cleaned.slice(clause.end, inPart[k + 1]?.index ?? end)
          : null
      )
      .filter((segment): segment is string => segment !== null);
    if (segments.length === 0) return false;
    const pattern = segments.join("|");
    // The node the parts start from keeps its table and properties: listing
    // tables means the same node with a different relationship each time.
    const anchor = /^\s*(?:[A-Za-z_]\w*\s*=\s*)?(\([^()]*\))/.exec(pattern);
    if (!anchor) return false;
    skeletons.push(
      anchor[1].replace(/^\(\s*[A-Za-z_]?\w*\s*/, "(").replace(/\s+/g, "") +
        pattern
          .slice(anchor.index + anchor[0].length)
          .replace(/\[[^\]]*\]/g, "[]")
          .replace(/<-|->/g, "-")
          .replace(/\(\s*[A-Za-z_]?\w*\s*(?::\s*[\w|:]+)?/g, "(")
          .replace(/\{[^}]*\}/g, "{}")
          .replace(/\s+/g, "")
    );
    const labels = [
      ...pattern.matchAll(/\[[^\]]*?:\s*([A-Za-z_][\w|:]*)[^\]]*\]/g),
    ].map((m) => m[1].toLowerCase());
    tables.push([...new Set(labels)].sort().join(","));
  }
  return (
    skeletons.length > 1 &&
    skeletons.every((s) => s === skeletons[0]) &&
    new Set(tables).size > 1
  );
}

/** An aggregate call and whether it has DISTINCT. `count_star` before `count`. */
const AGGREGATE_CALL =
  /\b(count_star|count|collect|sum|avg|min|max)\s*\(\s*(DISTINCT\b)?/gi;

/** Index of the parenthesis that closes the one just before `open`, or -1. */
function closingParen(text: string, open: number): number {
  let depth = 1;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

/**
 * The same value as a DISTINCT aggregate, computed from a plain `collect`,
 * so the clause has no DISTINCT aggregate left and keeps every row. Like
 * the aggregates, `collect` skips nulls; on a group with only nulls it gives
 * null, which `count` turns into 0. The result can stand in any expression:
 * the only one that is not a single call is in parentheses.
 */
function withoutDistinct(name: string, arg: string): string {
  const unique = `list_distinct(collect(${arg}))`;
  switch (name) {
    case "count":
      return `coalesce(size(${unique}), 0)`;
    case "collect":
      return unique;
    case "sum":
      return `list_sum(${unique})`;
    case "avg":
      return `(1.0 * list_sum(${unique}) / size(${unique}))`;
    default: // min, max: duplicates do not change them
      return `${name}(${arg})`;
  }
}

/**
 * A DISTINCT aggregate next to a plain one in the same grouped WITH or
 * RETURN, such as `c.name, count(DISTINCT a), max(a.altitude)`. kuzu-wasm
 * 0.11.3 (the last release) runs it without an error but returns wrong
 * values for the plain aggregates: null for max, min, sum, avg and collect,
 * 0 for count and count(*), sometimes another column's value. Without a
 * grouping key, or with DISTINCT on every aggregate, the values are right.
 *
 * The fix replaces each DISTINCT aggregate with the same value built from
 * `list_distinct(collect(x))`. Removing duplicate rows in a WITH first would
 * also avoid the bug, but changes sum, avg and count(*), which need them.
 *
 * Calls are found in `original` masked to the same length, so an argument
 * is copied from the draft with its string literals intact.
 */
function mixedDistinctAggregateProblems(
  cleaned: string,
  clauses: Clause[],
  original?: string
): string[] {
  const source = original ?? cleaned;
  const masked =
    original === undefined
      ? cleaned
      : maskStringsAndCommentsKeepingLength(original);
  const problems: string[] = [];
  const found = original === undefined ? clauses : topLevelClauses(masked);
  found.forEach((clause, i) => {
    if (clause.keyword !== "WITH" && clause.keyword !== "RETURN") return;
    let start = clause.end;
    const end = found[i + 1]?.index ?? masked.length;
    const leading = /^\s*DISTINCT\b/i.exec(masked.slice(start, end));
    if (leading) start += leading[0].length;
    const items = masked.slice(start, end);

    const hasKey = splitItems(items).some(
      (item) => !new RegExp(AGGREGATE_CALL.source, "i").test(item)
    );
    const replacements: string[] = [];
    let plain: string | null = null;
    let widens = false;
    for (const m of items.matchAll(AGGREGATE_CALL)) {
      const name = m[1].toLowerCase();
      if (!m[2]) {
        plain ??= `${name}(…)`;
        continue;
      }
      const at = start + m.index!;
      const close = closingParen(masked, at + m[0].indexOf("(") + 1);
      if (close < 0 || close > end) continue;
      const arg = source.slice(at + m[0].length, close).trim();
      if (name === "sum" || name === "avg") widens = true;
      replacements.push(
        `"${source.slice(at, close + 1)}" with "${withoutDistinct(name, arg)}"`
      );
    }
    if (replacements.length === 0 || !plain || !hasKey) return;
    problems.push(
      `A DISTINCT aggregate and ${plain} in the same ${clause.keyword} with grouping keys: Kuzu then returns wrong values (null or 0) for every aggregate without DISTINCT. Keep the rows and the other aggregates as they are, and replace ${replacements.join(", and ")}.` +
        (widens
          ? " list_sum adds in the column's own type, while sum widens integers to INT128: on an integer column whose total can pass the INT64 range, write CAST(x AS INT128) inside collect."
          : "")
    );
  });
  return problems;
}

export function structureProblems(
  cleaned: string,
  schema: StructureSchema = {},
  /** The draft before masking, for copying text such as string literals. */
  original?: string
): string[] {
  const clauses = topLevelClauses(cleaned);
  const pathVariables = new Set(
    [...cleaned.matchAll(/\bMATCH\s+([A-Za-z_]\w*)\s*=/gi)].map((m) => m[1])
  );
  const problems = [
    ...sqlProblems(cleaned),
    ...functionProblems(cleaned),
    ...scopeProblems(cleaned, clauses, schema),
    ...unionProblems(cleaned, clauses),
    ...clauseOrderProblems(cleaned, clauses),
    ...distinctOrderProblems(cleaned, clauses),
    ...mixedDistinctAggregateProblems(cleaned, clauses, original),
    ...optionalWhereProblems(cleaned, clauses),
    ...patternProblems(
      patternSegments(cleaned, clauses),
      pathVariables,
      schema
    ),
  ];
  return [...new Set(problems)];
}

/**
 * SQL written as Cypher. The rules say it is not SQL, yet these were most
 * of the Cypher failures in the 2026-11-23 runs (qwen3.5 4B/9B, 7 of 27):
 * Kuzu reports them as a parse error at an offset, which a small model did
 * not turn into the Cypher form.
 */
const SQL: [RegExp, string][] = [
  [
    /\bGROUP\s+BY\b/i,
    'Cypher has no GROUP BY: rows are grouped by the items of a WITH or RETURN that are not aggregates. Write "WITH c.name AS country, count(*) AS n" (grouped by country).',
  ],
  [
    /\bHAVING\b/i,
    'Cypher has no HAVING: filter an aggregate after the WITH that computes it, "WITH c, count(*) AS n WHERE n >= 2".',
  ],
  [
    /\bOVER\s*\(|\bPARTITION\s+BY\b/i,
    'Kuzu has no window functions (OVER, PARTITION BY): compute the value per group in one WITH ("WITH a, max(r.carriers) AS top"), then MATCH the rows again and keep those WHERE the value equals it.',
  ],
  [
    /\bNULLS\s+(?:FIRST|LAST)\b/i,
    "Kuzu has no NULLS FIRST or NULLS LAST: drop it, and filter nulls with WHERE x IS NOT NULL when they must go.",
  ],
  [
    /\bSELECT\b|\bFROM\s*[({]/i,
    "Cypher has no SELECT or FROM subqueries: chain MATCH and WITH clauses, and test a pattern with EXISTS { MATCH … }.",
  ],
];

function sqlProblems(cleaned: string): string[] {
  return SQL.filter(([pattern]) => pattern.test(cleaned)).map(([, fix]) => fix);
}

/** The arguments of the call whose "(" is at `open`, split at top-level commas. */
function callArguments(text: string, open: number): string[] {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) return splitItems(text.slice(open + 1, i));
    }
  }
  return [];
}

/** Variables of variable-length relationships: [e:R*1..3], [e* SHORTEST …]. */
function recursiveVariables(cleaned: string): Set<string> {
  return new Set(
    [...cleaned.matchAll(/\[\s*([A-Za-z_]\w*)\s*(?::[^\]]*)?\*/g)].map(
      (m) => m[1]
    )
  );
}

/**
 * Functions used the way another language uses them: min/max of two values
 * (they aggregate one value over rows), and a property read on a whole
 * variable-length path of relationships (C16 in 4 of 6 runs since rules v29).
 */
function functionProblems(cleaned: string): string[] {
  const problems: string[] = [];
  for (const m of cleaned.matchAll(/\b(min|max)\s*\(/gi)) {
    if (callArguments(cleaned, m.index + m[0].length - 1).length > 1) {
      problems.push(
        `${m[1]}() aggregates one value over rows and takes one argument. For the ${m[1].toLowerCase() === "min" ? "smaller" : "larger"} of two values write CASE WHEN a ${m[1].toLowerCase() === "min" ? "<" : ">"} b THEN a ELSE b END.`
      );
      break;
    }
  }
  for (const name of recursiveVariables(cleaned)) {
    const use = new RegExp(`(?<![\\w.])${name}\\.([A-Za-z_]\\w*)`).exec(
      cleaned
    );
    if (use) {
      problems.push(
        `"${name}.${use[1]}": ${name} is a whole variable-length path of relationships, not one relationship, so ${name}.${use[1]} is not one value. For the total weight of a WSHORTEST path read cost(${name}); for the values along it use properties(rels(${name}), '${use[1]}'), a list.`
      );
    }
  }
  return problems;
}

/** Text with everything inside brackets and braces blanked: their names are their own. */
const blankNested = (text: string) => {
  let out = "";
  let depth = 0;
  for (const c of text) {
    if (c === "[" || c === "{") depth++;
    out += depth > 0 ? " " : c;
    if ((c === "]" || c === "}") && depth > 0) depth--;
  }
  return out;
};

/** Names a WITH or RETURN passes on: its aliases and its bare variables. */
function itemNames(items: string): { names: string[]; star: boolean } {
  const names: string[] = [];
  let star = false;
  for (const item of splitItems(items.replace(/^\s*DISTINCT\b/i, ""))) {
    if (item === "*") star = true;
    const alias = /\bAS\s+([A-Za-z_]\w*)\s*$/i.exec(item);
    if (alias) names.push(alias[1]);
    else if (/^[A-Za-z_]\w*$/.test(item)) names.push(item);
  }
  return { names, star };
}

/** Variables a MATCH, OPTIONAL MATCH or UNWIND binds, with their table when one is named. */
function bindings(segment: string): Map<string, string | null> {
  const bound = new Map<string, string | null>();
  for (const m of segment.matchAll(
    /[([]\s*([A-Za-z_]\w*)\s*(?::\s*([A-Za-z_]\w*)(?![\w|]))?/g
  )) {
    if (!bound.has(m[1]) || m[2]) bound.set(m[1], m[2] ?? null);
  }
  for (const m of segment.matchAll(/\b([A-Za-z_]\w*)\s*=\s*\(/g)) {
    if (!bound.has(m[1])) bound.set(m[1], null);
  }
  return bound;
}

/**
 * Variables read after a WITH that did not pass them on (3 failures of 27
 * in the 2026-11-23 runs), and properties a table does not have ("s.icao"
 * on a SERVES relationship). Kuzu reports the first as "not in scope" and
 * a small model then moved the wrong line; here the message names the WITH
 * and what it passes. Only reads of the form x.prop are checked: a bare
 * name can be a function or a keyword.
 */
function scopeProblems(
  cleaned: string,
  clauses: Clause[],
  schema: StructureSchema
): string[] {
  const problems: string[] = [];
  const properties = new Map(
    Object.entries(schema.properties ?? {}).map(([table, names]) => [
      table.toLowerCase(),
      { table, names: new Set(names.map((n) => n.toLowerCase())), list: names },
    ])
  );
  let scope = new Map<string, string | null>();
  let lastWith: string[] | null = null;
  const visible = (name: string) =>
    scope.has(name) ||
    [...scope.keys()].some((k) => k.toLowerCase() === name.toLowerCase());
  const checkReads = (text: string, where: string) => {
    // Names a lambda or a quantifier binds for itself: (acc, x) -> …,
    // x -> …, ANY(x IN list WHERE …).
    const local = new Set<string>();
    for (const m of text.matchAll(/\(([^()]*)\)\s*->/g)) {
      for (const name of m[1].split(",")) local.add(name.trim());
    }
    for (const m of text.matchAll(/\b([A-Za-z_]\w*)\s*->/g)) local.add(m[1]);
    for (const m of text.matchAll(/\b([A-Za-z_]\w*)\s+IN\b/gi)) local.add(m[1]);
    for (const m of blankNested(text).matchAll(
      /(?<![\w.$])([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)/g
    )) {
      const [, name, property] = m;
      if (local.has(name)) continue;
      if (!visible(name)) {
        if (lastWith) {
          problems.push(
            `"${name}.${property}" in ${where} reads ${name}, which the WITH before it does not pass on (it passes ${lastWith.join(", ") || "nothing"}). Add ${name} to that WITH, or read the value it was given a name for.`
          );
        }
        continue;
      }
      const table = scope.get(name);
      const known = table ? properties.get(table.toLowerCase()) : undefined;
      if (
        known &&
        !property.startsWith("_") &&
        !known.names.has(property.toLowerCase())
      ) {
        problems.push(
          `"${name}.${property}": ${name} comes from the table ${known.table}, which has no property ${property}. ${known.list.length ? `Its properties: ${known.list.join(", ")}.` : "It has no properties."}`
        );
      }
    }
  };
  clauses.forEach((clause, i) => {
    const text = cleaned.slice(
      clause.end,
      clauses[i + 1]?.index ?? cleaned.length
    );
    switch (clause.keyword) {
      case "MATCH":
      case "OPTIONAL MATCH":
        for (const [name, table] of bindings(text)) {
          if (!scope.has(name) || table) scope.set(name, table);
        }
        // Property maps inside the pattern are checked with the rest.
        checkReads(text.replace(/\[[^\]]*\]|\([^()]*\)/g, " "), clause.keyword);
        break;
      case "UNWIND": {
        checkReads(text.replace(/\bAS\s+[A-Za-z_]\w*\s*$/i, ""), "UNWIND");
        const alias = /\bAS\s+([A-Za-z_]\w*)\s*$/i.exec(text);
        if (alias) scope.set(alias[1], null);
        break;
      }
      case "WITH": {
        checkReads(text, "WITH");
        const { names, star } = itemNames(text);
        const next = new Map<string, string | null>(star ? scope : []);
        for (const name of names) next.set(name, scope.get(name) ?? null);
        scope = next;
        lastWith = star ? [...scope.keys()] : names;
        break;
      }
      case "RETURN": {
        checkReads(text, "RETURN");
        for (const name of itemNames(text).names) {
          if (!scope.has(name)) scope.set(name, null);
        }
        break;
      }
      case "WHERE":
      case "ORDER BY":
        checkReads(text, clause.keyword);
        break;
      default:
        if (clause.keyword.startsWith("UNION")) {
          scope = new Map();
          lastWith = null;
        }
    }
  });
  return [...new Set(problems)];
}
