import { CYPHER_DEFAULT_LIMIT } from "../result-caps";

export type StatementRange = { start: number; end: number };

export function splitStatementRanges(code: string): StatementRange[] {
  const ranges: StatementRange[] = [];
  let start = 0;
  let i = 0;

  while (i < code.length) {
    const c = code[i];
    const next = code[i + 1];

    if (c === "'" || c === '"') {
      const quote = c;
      i++;
      while (i < code.length) {
        if (code[i] === "\\") {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (c === "/" && next === "/") {
      i += 2;
      while (i < code.length && code[i] !== "\n") i++;
      continue;
    }

    if (c === "/" && next === "*") {
      i += 2;
      while (i + 1 < code.length && !(code[i] === "*" && code[i + 1] === "/")) {
        i++;
      }
      i += 2;
      continue;
    }

    if (c === ";") {
      ranges.push({ start, end: i });
      start = i + 1;
    }
    i++;
  }

  ranges.push({ start, end: code.length });
  return ranges;
}

/** Comments and string literals removed so keyword checks stay at the Cypher level. */
export function maskStringsAndComments(statement: string): string {
  let out = "";
  let i = 0;
  while (i < statement.length) {
    const c = statement[i];
    const next = statement[i + 1];
    if (c === "'" || c === '"') {
      const quote = c;
      i++;
      out += " ";
      while (i < statement.length) {
        if (statement[i] === "\\") {
          i += 2;
          continue;
        }
        if (statement[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (c === "/" && next === "/") {
      while (i < statement.length && statement[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && next === "*") {
      i += 2;
      while (
        i + 1 < statement.length &&
        !(statement[i] === "*" && statement[i + 1] === "/")
      ) {
        i++;
      }
      i += 2;
      out += " ";
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** True when LIMIT or SKIP appears outside parentheses, strings, and comments. */
export function statementHasTopLevelLimit(statement: string): boolean {
  const cleaned = maskStringsAndComments(statement);
  let depth = 0;
  const token = /[A-Za-z_]+|\(|\)/g;
  let match: RegExpExecArray | null;
  while ((match = token.exec(cleaned))) {
    const word = match[0];
    if (word === "(") {
      depth++;
      continue;
    }
    if (word === ")") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0) {
      const upper = word.toUpperCase();
      if (upper === "LIMIT" || upper === "SKIP") return true;
    }
  }
  return false;
}

/**
 * If the last non-empty statement has no top-level LIMIT or SKIP, append
 * `LIMIT <default>`. Earlier statements are left unchanged.
 */
export function ensureCypherDefaultLimit(
  code: string,
  limit: number = CYPHER_DEFAULT_LIMIT
): { query: string; appended: boolean } {
  if (!code.trim()) return { query: code, appended: false };

  const ranges = splitStatementRanges(code);
  let last = -1;
  for (let i = ranges.length - 1; i >= 0; i--) {
    if (code.slice(ranges[i].start, ranges[i].end).trim()) {
      last = i;
      break;
    }
  }
  if (last < 0) return { query: code, appended: false };

  const { start, end } = ranges[last];
  const statement = code.slice(start, end);
  if (statementHasTopLevelLimit(statement)) {
    return { query: code, appended: false };
  }

  const trailing = statement.match(/\s*$/)?.[0] ?? "";
  const body = statement.slice(0, statement.length - trailing.length);
  const next = `${body} LIMIT ${limit}${trailing}`;
  return {
    query: code.slice(0, start) + next + code.slice(end),
    appended: true,
  };
}
