import {
  maskStringsAndComments,
  splitStatementRanges,
} from "~/features/visualizer/queries/ensure-cypher-limit";

export type DraftInspection =
  | { ok: true; query: string }
  | { ok: false; reason: string };

/** Clauses that change data, schema or database settings, or read files. */
const BLOCKED = new Set([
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

function stripFence(text: string): string {
  const fenced = /^\s*```[a-zA-Z]*\s*\n([\s\S]*?)\n?```\s*$/.exec(text);
  return (fenced ? fenced[1] : text).trim();
}

/** Backtick-quoted identifiers are names, not keywords. */
const maskQuotedIdentifiers = (text: string) => text.replace(/`[^`]*`/g, " ");

/**
 * Decide whether a drafted query may be offered to the user. Exactly one
 * statement is allowed, it must be a read (start with MATCH, OPTIONAL MATCH,
 * UNWIND, WITH or RETURN), and it may not contain a clause that writes. The
 * checks run on the text with strings and comments removed, and a keyword
 * used as a property name (`n.set`) is not a clause.
 *
 * This is enforced here, not left to the prompt: a model that ignores its
 * rules still cannot put a write into the editor.
 */
export function inspectCypherDraft(raw: string): DraftInspection {
  const text = stripFence(raw);
  if (!text) return { ok: false, reason: "The draft is empty." };

  const statements = splitStatementRanges(text)
    .map(({ start, end }) => text.slice(start, end).trim())
    .filter((statement) => maskStringsAndComments(statement).trim());
  if (statements.length !== 1) {
    return { ok: false, reason: "The draft must be a single statement." };
  }

  const query = statements[0];
  const cleaned = maskQuotedIdentifiers(maskStringsAndComments(query));
  const word = /[A-Za-z_][A-Za-z0-9_]*/g;
  let first: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = word.exec(cleaned))) {
    const upper = match[0].toUpperCase();
    first ??= upper;
    const isProperty = cleaned[match.index - 1] === ".";
    if (!isProperty && BLOCKED.has(upper)) {
      return {
        ok: false,
        reason: `The draft uses ${upper}, and AI assist only drafts read-only queries.`,
      };
    }
  }
  if (!first || !READ_STARTS.has(first)) {
    return {
      ok: false,
      reason:
        "The draft is not a read query (it must start with MATCH, UNWIND, WITH or RETURN).",
    };
  }
  return { ok: true, query };
}
