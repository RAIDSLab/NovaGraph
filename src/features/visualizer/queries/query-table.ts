import {
  stringifyQueryCell,
  type ClassifiedCell,
  type ParsedQueryRow,
} from "./parse-query-rows";

/** What a result column holds, judged from its non-empty cells. */
export type ColumnKind = "number" | "node" | "edge" | "nodes" | "text" | "json";

export type SortDirection = "asc" | "desc";
export type SortState = { column: string; direction: SortDirection } | null;

const isEmpty = (cell: ClassifiedCell) =>
  cell.kind === "scalar" && (cell.value === null || cell.value === "");

export function numericValue(cell: ClassifiedCell): number | null {
  if (cell.kind !== "scalar") return null;
  if (typeof cell.value === "number") {
    return Number.isFinite(cell.value) ? cell.value : null;
  }
  if (typeof cell.value === "bigint") return Number(cell.value);
  return null;
}

export function columnKind(
  column: string,
  rows: readonly ParsedQueryRow[]
): ColumnKind {
  let kind: ColumnKind | null = null;
  for (const row of rows) {
    const cell = row[column];
    if (!cell || isEmpty(cell)) continue;
    const cellKind: ColumnKind =
      cell.kind === "scalar"
        ? numericValue(cell) !== null
          ? "number"
          : "text"
        : cell.kind;
    if (kind === null) kind = cellKind;
    else if (kind !== cellKind) return kind === "json" ? "json" : "text";
  }
  return kind ?? "text";
}

/** CSS grid track per kind: numbers narrow, edges and paths wide. */
export const COLUMN_TRACK: Record<ColumnKind, string> = {
  number: "minmax(8rem, 0.7fr)",
  node: "minmax(10rem, 1fr)",
  edge: "minmax(16rem, 1.4fr)",
  nodes: "minmax(18rem, 2fr)",
  text: "minmax(10rem, 1.5fr)",
  json: "minmax(12rem, 1.5fr)",
};

/** Min and max of a number column; null when it has no spread to draw. */
export function numberRange(
  column: string,
  rows: readonly ParsedQueryRow[]
): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  for (const row of rows) {
    const value = numericValue(row[column]);
    if (value === null) continue;
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return max > min ? [min, max] : null;
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

/** Stable sort; empty cells go last in both directions. */
export function sortRows(
  rows: readonly ParsedQueryRow[],
  sort: SortState,
  kind: ColumnKind | undefined,
  /** Display name of a node id, so node columns sort by what is shown. */
  nameOf: (kuzuId: string) => string = (id) => id
): readonly ParsedQueryRow[] {
  if (!sort) return rows;
  const { column, direction } = sort;
  const sign = direction === "asc" ? 1 : -1;
  const keyed = rows.map((row, index) => {
    const cell = row[column];
    const empty = !cell || isEmpty(cell);
    const key =
      kind === "number"
        ? numericValue(cell)
        : kind === "nodes" && cell?.kind === "nodes"
          ? cell.nodes.length
          : empty
            ? ""
            : sortText(cell, nameOf);
    return { row, index, empty: empty || key === null, key };
  });
  keyed.sort((a, b) => {
    if (a.empty !== b.empty) return a.empty ? 1 : -1;
    if (a.empty) return a.index - b.index;
    const order =
      typeof a.key === "number" && typeof b.key === "number"
        ? a.key - b.key
        : collator.compare(String(a.key), String(b.key));
    return order !== 0 ? sign * order : a.index - b.index;
  });
  return keyed.map((item) => item.row);
}

function sortText(
  cell: ClassifiedCell,
  nameOf: (kuzuId: string) => string
): string {
  switch (cell.kind) {
    case "node":
      return nameOf(cell.kuzuId);
    case "edge":
      return nameOf(cell.sourceId) + " " + nameOf(cell.targetId);
    default:
      return stringifyQueryCell(cell);
  }
}

/** A lone scalar (`RETURN count(*)`), shown as a number rather than a table. */
export function singleValue(
  columns: readonly string[],
  rows: readonly ParsedQueryRow[]
): { column: string; cell: ClassifiedCell } | null {
  if (columns.length !== 1 || rows.length !== 1) return null;
  const cell = rows[0][columns[0]];
  return cell?.kind === "scalar" ? { column: columns[0], cell } : null;
}
