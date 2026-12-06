import {
  maskStringsAndComments,
  splitStatementRanges,
} from "~/features/visualizer/queries/cypher-text";

export type QueryCheck = { ok: true } | { ok: false; error: string };

/** The part of a kuzu-wasm sync connection a check needs. */
type PreparingConnection = {
  prepare(statement: string): {
    isSuccess(): boolean;
    getErrorMessage(): string;
    close(): void;
  };
};

/**
 * Parse, bind and plan one statement without running it, to check a query
 * against the current schema. `prepare` never executes anything and Kuzu
 * refuses to prepare several statements, so nothing after a `;` can run;
 * the statement count is also checked here first, so this does not depend
 * on either the caller or Kuzu for that.
 */
export function checkQueryWithConnection(
  connection: PreparingConnection,
  query: string
): QueryCheck {
  const statements = splitStatementRanges(query).filter(({ start, end }) =>
    maskStringsAndComments(query.slice(start, end)).trim()
  );
  if (statements.length === 0) {
    return { ok: false, error: "The query is empty." };
  }
  if (statements.length > 1) {
    return { ok: false, error: "Only a single statement can be checked." };
  }
  const prepared = connection.prepare(query);
  try {
    return prepared.isSuccess()
      ? { ok: true }
      : {
          ok: false,
          error: prepared.getErrorMessage() || "The query is not valid",
        };
  } finally {
    prepared.close();
  }
}
