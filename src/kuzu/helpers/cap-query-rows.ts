import { CYPHER_HARD_ROW_CAP } from "~/features/visualizer/result-caps";

export type CappedRows<T> = {
  rows: T[];
  truncated: boolean;
  totalCount: number;
};

export function capQueryRows<T>(
  rows: T[],
  cap: number = CYPHER_HARD_ROW_CAP
): CappedRows<T> {
  if (rows.length <= cap) {
    return { rows, truncated: false, totalCount: rows.length };
  }
  return {
    rows: rows.slice(0, cap),
    truncated: true,
    totalCount: rows.length,
  };
}

export function truncationMessage(
  totalCount: number,
  cap = CYPHER_HARD_ROW_CAP
): string {
  return `Showing ${cap} of ${totalCount} rows (hard cap ${cap}).`;
}

export function withTruncationNote(
  message: string,
  truncated: boolean,
  totalCount: number
): string {
  if (!truncated) return message;
  return `${message} ${truncationMessage(totalCount)}`;
}
