export type StatementRange = { start: number; end: number };

/**
 * The end (exclusive) of a quoted span or comment starting at `i`, or -1 when
 * no span starts there. Follows Kuzu's lexer: `'…'` and `"…"` strings with
 * backslash escapes, `` `…` `` identifiers (a doubled backtick continues the
 * name), `// …` line comments and `/* … *\/` block comments. Every quote kind
 * must be known here: a `'` inside a backtick name read as the start of a
 * string would hide the text after it, `;` included, from every check.
 */
function skippedSpanEnd(code: string, i: number): number {
  const c = code[i];
  const next = code[i + 1];
  if (c === "'" || c === '"') {
    let j = i + 1;
    while (j < code.length) {
      if (code[j] === "\\") {
        j += 2;
        continue;
      }
      if (code[j] === c) return j + 1;
      j++;
    }
    return code.length;
  }
  if (c === "`") {
    const close = code.indexOf("`", i + 1);
    return close < 0 ? code.length : close + 1;
  }
  if (c === "/" && next === "/") {
    let j = i + 2;
    while (j < code.length && code[j] !== "\n") j++;
    return j;
  }
  if (c === "/" && next === "*") {
    const close = code.indexOf("*/", i + 2);
    return close < 0 ? code.length : close + 2;
  }
  return -1;
}

export function splitStatementRanges(code: string): StatementRange[] {
  const ranges: StatementRange[] = [];
  let start = 0;
  let i = 0;

  while (i < code.length) {
    const end = skippedSpanEnd(code, i);
    if (end >= 0) {
      i = end;
      continue;
    }
    if (code[i] === ";") {
      ranges.push({ start, end: i });
      start = i + 1;
    }
    i++;
  }

  ranges.push({ start, end: code.length });
  return ranges;
}

/**
 * Strings, backtick-quoted names and comments replaced by a space, so
 * keyword checks see only Cypher itself: `` `SET` `` is a name, not a clause.
 */
export function maskStringsAndComments(statement: string): string {
  let out = "";
  let i = 0;
  while (i < statement.length) {
    const end = skippedSpanEnd(statement, i);
    if (end >= 0) {
      out += " ";
      i = end;
      continue;
    }
    out += statement[i];
    i++;
  }
  return out;
}

/**
 * Like maskStringsAndComments, but each string, quoted name and comment
 * becomes as many spaces as it was long, so a position in the result is the
 * same position in the statement. For copying text such as a string literal
 * back out of the statement after finding it in the masked text.
 */
export function maskStringsAndCommentsKeepingLength(statement: string): string {
  let out = "";
  let i = 0;
  while (i < statement.length) {
    const end = skippedSpanEnd(statement, i);
    if (end >= 0) {
      out += " ".repeat(end - i);
      i = end;
      continue;
    }
    out += statement[i];
    i++;
  }
  return out;
}

/**
 * Words that can change the graph, its schema or the open database. Anything
 * else a statement may start with (CALL included) is treated as a change too:
 * only plain reads are let through.
 */
const GRAPH_CHANGING = new Set([
  "CREATE",
  "MERGE",
  "DELETE",
  "DETACH",
  "SET",
  "REMOVE",
  "DROP",
  "ALTER",
  "COPY",
  "LOAD",
  "INSTALL",
  "ATTACH",
  "USE",
  "IMPORT",
  "EXPORT",
  "CALL",
  "BEGIN",
  "COMMIT",
  "ROLLBACK",
  "CHECKPOINT",
]);
const READ_STARTS = new Set(["MATCH", "OPTIONAL", "UNWIND", "WITH", "RETURN"]);

/**
 * True only when every statement in `code` is a plain read (starts with
 * MATCH, OPTIONAL MATCH, UNWIND, WITH or RETURN and uses no clause that
 * changes data). Running such code cannot change the graph, so it is not
 * counted as an edit. When unsure, false: a read counted as an edit only
 * marks earlier results as outdated, while an edit missed would not.
 */
export function isReadOnlyCypher(code: string): boolean {
  const statements = splitStatementRanges(code)
    .map(({ start, end }) => maskStringsAndComments(code.slice(start, end)))
    .filter((statement) => statement.trim());
  if (statements.length === 0) return false;
  const word = /[A-Za-z_][A-Za-z0-9_]*/g;
  for (const statement of statements) {
    let first: string | null = null;
    let match: RegExpExecArray | null;
    word.lastIndex = 0;
    while ((match = word.exec(statement))) {
      const upper = match[0].toUpperCase();
      first ??= upper;
      // `n.set` is a property, not a clause.
      if (statement[match.index - 1] === ".") continue;
      if (GRAPH_CHANGING.has(upper)) return false;
    }
    if (!first || !READ_STARTS.has(first)) return false;
  }
  return true;
}
