import { condenseKuzuError } from "./kuzu-error";

/** What went wrong when the user ran a query, worth asking AI assist about. */
export type QueryIssue =
  | { kind: "error"; query: string; message: string }
  | { kind: "empty"; query: string };

type RunResult = {
  success?: boolean;
  successQueries?: { objects?: unknown[]; totalCount?: number }[];
  failedQueries?: { message?: string }[];
};

/**
 * An error, or a read that came back with no rows: the two outcomes where a
 * drafted query most often has a wrong arrow, label or filter. A query that
 * returned rows is not second-guessed.
 */
export function queryIssue(
  query: string,
  result: RunResult
): QueryIssue | null {
  if (!result.success) {
    const message = (result.failedQueries ?? [])
      .map((failed) => failed.message)
      .filter((m): m is string => typeof m === "string" && m.trim() !== "")
      .map((m) => condenseKuzuError(m, query))
      .join(" ");
    return { kind: "error", query, message: message || "The query failed." };
  }
  const last = result.successQueries?.at(-1);
  const rows = last?.totalCount ?? last?.objects?.length ?? 0;
  return rows === 0 ? { kind: "empty", query } : null;
}

/** The request put into the AI panel; the user can edit it before asking. */
export function fixQuestion(issue: QueryIssue): string {
  return issue.kind === "error"
    ? `Fix this query. Kuzu said: ${issue.message}\n\n${issue.query.trim()}`
    : `This query ran but returned no rows, and I expected some. Find what is wrong (a relationship direction, a label, a property name or a filter) and draft a corrected query:\n\n${issue.query.trim()}`;
}
