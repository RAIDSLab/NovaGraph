export type Row = Record<string, unknown>;

/** Values as comparable strings: numbers rounded, everything else stringified. */
function normalize(value: unknown): string {
  if (typeof value === "bigint") return String(value);
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : value.toFixed(6);
  }
  if (value === null || value === undefined) return "null";
  if (typeof value === "object") {
    return JSON.stringify(value, (_, v) =>
      typeof v === "bigint" ? String(v) : v
    );
  }
  return String(value);
}

const cells = (row: Row) => Object.values(row).map(normalize);

/** True when every value of `gold` appears in `row` (extra columns are fine). */
function covers(row: string[], gold: string[]): boolean {
  const pool = [...row];
  for (const value of gold) {
    const index = pool.indexOf(value);
    if (index < 0) return false;
    pool.splice(index, 1);
  }
  return true;
}

/**
 * Whether a model's result answers the question as the gold query does: the
 * same number of rows, each gold row matched by a distinct result row holding
 * all of its values. Column names and column order are ignored, and so is row
 * order unless the question asked for one.
 */
export function sameAnswer(actual: Row[], gold: Row[], ordered: boolean) {
  if (actual.length !== gold.length) return false;
  const rows = actual.map(cells);
  const wanted = gold.map(cells);
  if (ordered) return wanted.every((row, i) => covers(rows[i], row));
  const used = new Set<number>();
  return wanted.every((row) => {
    const index = rows.findIndex((r, i) => !used.has(i) && covers(r, row));
    if (index < 0) return false;
    used.add(index);
    return true;
  });
}
