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

export type RelationshipPair = { name: string; from: string; to: string };

export type StructureSchema = {
  /** FROM/TO pairs of each relationship table, for the direction check. */
  relPairs?: readonly RelationshipPair[];
  /** On an undirected graph the app ignores arrows, so direction is not checked. */
  directed?: boolean;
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
  return repeated
    ? [
        `UNION is not needed for "either direction": use one MATCH with a pattern without an arrow, (a)-[:R]-(b), and a single RETURN.`,
      ]
    : [];
}

export function structureProblems(
  cleaned: string,
  schema: StructureSchema = {}
): string[] {
  const clauses = topLevelClauses(cleaned);
  const pathVariables = new Set(
    [...cleaned.matchAll(/\bMATCH\s+([A-Za-z_]\w*)\s*=/gi)].map((m) => m[1])
  );
  const problems = [
    ...unionProblems(cleaned, clauses),
    ...clauseOrderProblems(cleaned, clauses),
    ...distinctOrderProblems(cleaned, clauses),
    ...patternProblems(
      patternSegments(cleaned, clauses),
      pathVariables,
      schema
    ),
  ];
  return [...new Set(problems)];
}
