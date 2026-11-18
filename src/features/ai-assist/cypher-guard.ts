import { structureProblems, type StructureSchema } from "./cypher-structure";
import {
  maskStringsAndComments,
  splitStatementRanges,
} from "~/features/visualizer/queries/ensure-cypher-limit";

export type DraftInspection =
  | { ok: true; query: string }
  | {
      ok: false;
      reason: string;
      /**
       * True when the model can be asked to fix the draft (an unbounded
       * path); false when the draft must simply be refused (a write).
       */
      fixable: boolean;
      /**
       * Whether a draft that is still wrong after the repairs may be handed
       * to the user with a warning. Not for unbounded paths: running one can
       * take very long.
       */
      handOver?: boolean;
    };

/** Longest variable-length path a draft may ask for. */
export const MAX_PATH_HOPS = 10;

/**
 * Variable-length relationships in a pattern, as the text after `*` up to
 * the closing bracket: `[:R*1..3]` gives "1..3", `[:R* SHORTEST 1..10]`
 * gives " SHORTEST 1..10", `[:R*]` gives "".
 */
function pathRanges(cleaned: string): string[] {
  const ranges: string[] = [];
  // Only relationship patterns (`-[`), not lists or list comprehensions,
  // where `*` is multiplication.
  const bracket = /-\s*\[([^\[\]]*)\]/g;
  let match: RegExpExecArray | null;
  while ((match = bracket.exec(cleaned))) {
    const star = match[1].indexOf("*");
    if (star >= 0) ranges.push(match[1].slice(star + 1));
  }
  return ranges;
}

/**
 * The problem with a variable-length range, or null when it is bounded and
 * short enough. Kuzu accepts `*` and `*1..` and silently allows up to 30
 * hops, which turns "neighbours" into most of the graph.
 */
export function pathRangeProblem(range: string): string | null {
  const body = range
    .replace(/\b(ALL\s+)?(W?SHORTEST)\b(\s*\([^)]*\))?/i, "")
    .replace(/\(.*$/s, "")
    .trim();
  const bounded = /^(\d+)?\s*\.\.\s*(\d+)$/.exec(body);
  const exact = /^(\d+)$/.exec(body);
  const upper = bounded ? Number(bounded[2]) : exact ? Number(exact[1]) : null;
  if (upper === null) {
    return `A variable-length path has no upper bound ("*${range.trim()}"). Write it as *1..N with N at most ${MAX_PATH_HOPS}; for direct neighbours use a single-hop pattern without *.`;
  }
  if (upper > MAX_PATH_HOPS) {
    return `A variable-length path allows up to ${upper} hops. Use at most ${MAX_PATH_HOPS}.`;
  }
  return null;
}

/** Table names of the current graph, for checking a draft before Kuzu does. */
export type SchemaNames = {
  nodeTables: readonly string[];
  relTables: readonly string[];
} & StructureSchema;

/** `A|B`, `A|:B` → ["A", "B"]. */
const labelsOf = (text: string) =>
  text
    .split(/\|:?/)
    .map((label) => label.trim())
    .filter(Boolean);

/**
 * Mistakes Kuzu reports only as "Invalid input … offset 177", which a small
 * model often cannot place: a node table written in square brackets, a
 * relationship table in parentheses, a table that does not exist, a range
 * without `*`. Each problem names the exact text and its fix.
 */
export function schemaProblems(cleaned: string, schema: SchemaNames): string[] {
  const nodes = new Map(schema.nodeTables.map((t) => [t.toLowerCase(), t]));
  const rels = new Map(schema.relTables.map((t) => [t.toLowerCase(), t]));
  if (nodes.size === 0 && rels.size === 0) return [];
  const problems: string[] = [];
  const known = () =>
    `Node tables: ${[...nodes.values()].join(", ") || "none"}. Relationship tables: ${[...rels.values()].join(", ") || "none"}.`;
  const add = (problem: string) => {
    if (!problems.includes(problem)) problems.push(problem);
  };

  // Labels in square brackets: relationship patterns.
  const bracket = /\[\s*([A-Za-z_]\w*)?\s*:\s*([^\]\s*{]+)/g;
  let match: RegExpExecArray | null;
  while ((match = bracket.exec(cleaned))) {
    const variable = match[1] ?? "";
    for (const raw of labelsOf(match[2])) {
      const missingStar = /^([A-Za-z_]\w*?)(\d*\.\.\d+|\d+)$/.exec(raw);
      if (missingStar && rels.has(missingStar[1].toLowerCase())) {
        add(
          `"[${variable}:${raw}]": a variable-length relationship needs * before the range: [${variable}:${missingStar[1]}*${missingStar[2]}].`
        );
        continue;
      }
      const label = raw.toLowerCase();
      if (rels.has(label)) continue;
      if (nodes.has(label)) {
        const table = nodes.get(label)!;
        add(
          `"[${variable}:${raw}]": ${table} is a node table, so it goes in parentheses: (${variable || "n"}:${table}). Square brackets are only for relationships, such as -[:${[...rels.values()][0] ?? "REL"}]-.`
        );
      } else {
        add(
          `"[${variable}:${raw}]": there is no relationship table called ${raw}. ${known()}`
        );
      }
    }
  }

  // Labels in parentheses: node patterns.
  const paren = /\(\s*([A-Za-z_]\w*)?\s*:\s*([A-Za-z_][\w|:]*)/g;
  while ((match = paren.exec(cleaned))) {
    const variable = match[1] ?? "";
    for (const raw of labelsOf(match[2])) {
      const label = raw.toLowerCase();
      if (nodes.has(label)) continue;
      if (rels.has(label)) {
        const table = rels.get(label)!;
        add(
          `"(${variable}:${raw})": ${table} is a relationship table, so it goes in square brackets between two nodes: (a)-[${variable}:${table}]-(b).`
        );
      } else {
        add(
          `"(${variable}:${raw})": there is no node table called ${raw}. ${known()}`
        );
      }
    }
  }
  return problems;
}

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
export function inspectCypherDraft(
  raw: string,
  schema?: SchemaNames
): DraftInspection {
  const text = stripFence(raw);
  if (!text) return { ok: false, reason: "The draft is empty.", fixable: true };

  const statements = splitStatementRanges(text)
    .map(({ start, end }) => text.slice(start, end).trim())
    .filter((statement) => maskStringsAndComments(statement).trim());
  if (statements.length !== 1) {
    return {
      ok: false,
      reason: "The draft must be a single statement.",
      fixable: true,
    };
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
        fixable: false,
      };
    }
  }
  if (!first || !READ_STARTS.has(first)) {
    return {
      ok: false,
      reason:
        "The draft is not a read query (it must start with MATCH, UNWIND, WITH or RETURN).",
      fixable: false,
    };
  }
  const pathProblems = pathRanges(cleaned)
    .map(pathRangeProblem)
    .filter((problem): problem is string => problem !== null);
  const problems = [
    ...pathProblems,
    ...(schema ? schemaProblems(cleaned, schema) : []),
    ...structureProblems(cleaned, schema),
  ];
  if (problems.length > 0) {
    return {
      ok: false,
      reason: problems.join(" "),
      fixable: true,
      handOver: pathProblems.length === 0,
    };
  }
  return { ok: true, query };
}
