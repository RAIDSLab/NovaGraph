/** Visits per node over a walk: the start node, then every step's target. */
export function countVisits(
  source: string,
  path: readonly { to: string }[]
): { counts: [string, number][]; positions: number } {
  const counts = new Map<string, number>([[source, 1]]);
  for (const step of path) {
    counts.set(step.to, (counts.get(step.to) ?? 0) + 1);
  }
  const sorted = [...counts.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );
  return { counts: sorted, positions: path.length + 1 };
}
