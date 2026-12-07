import { useMemo } from "react";

import { useStore } from "../../hooks/use-store";

/**
 * Beside a single-source path table on wide screens: how much of the graph
 * the source reaches and how far away those nodes are, by hop count.
 */
export function ReachSummary({
  paths,
  className,
}: {
  paths: readonly { path: readonly string[] }[];
  className?: string;
}) {
  const { database } = useStore();
  const others = Math.max(0, database.graph.nodes.length - 1);

  const { buckets, maxHops, mean } = useMemo(() => {
    const counts = new Map<number, number>();
    let total = 0;
    for (const { path } of paths) {
      const hops = Math.max(0, path.length - 1);
      counts.set(hops, (counts.get(hops) ?? 0) + 1);
      total += hops;
    }
    const sorted = [...counts.entries()].sort((a, b) => a[0] - b[0]);
    return {
      buckets: sorted,
      maxHops: sorted.at(-1)?.[0] ?? 0,
      mean: paths.length > 0 ? total / paths.length : 0,
    };
  }, [paths]);

  const largest = Math.max(1, ...buckets.map(([, count]) => count));
  const share = others > 0 ? (paths.length / others) * 100 : 0;

  return (
    <aside
      aria-label="Reachability summary"
      className={className ?? "flex w-72 shrink-0 flex-col gap-3 text-sm"}
    >
      <div className="grid grid-cols-3 gap-2">
        <Stat
          label="Reached"
          value={paths.length.toLocaleString()}
          note={`${share < 1 && share > 0 ? "<1" : Math.round(share)}% of nodes`}
        />
        <Stat label="Farthest" value={`${maxHops}`} note="hops" />
        <Stat label="Average" value={mean.toFixed(1)} note="hops" />
      </div>
      {buckets.length > 0 && (
        <div className="min-h-0 overflow-auto rounded-md border border-border p-3">
          <p className="mb-2 font-medium text-typography-primary">
            Nodes by distance
          </p>
          <div className="space-y-1.5">
            {buckets.map(([hops, count]) => (
              <div
                key={hops}
                className="grid grid-cols-[3.5rem_minmax(0,1fr)_3rem] items-center gap-2"
              >
                <span className="text-typography-secondary tabular-nums">
                  {hops} {hops === 1 ? "hop" : "hops"}
                </span>
                <span className="h-2 overflow-hidden rounded-full bg-neutral-low">
                  <span
                    className="block h-full rounded-full bg-primary"
                    style={{ width: `${(count / largest) * 100}%` }}
                  />
                </span>
                <span className="text-right tabular-nums">
                  {count.toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}

export function Stat({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note: string;
}) {
  return (
    <div className="rounded-md border border-border px-2.5 py-2">
      <p className="text-xs text-typography-secondary">{label}</p>
      <p className="text-lg font-semibold tabular-nums leading-tight">
        {value}
      </p>
      <p className="text-xs text-typography-tertiary">{note}</p>
    </div>
  );
}
