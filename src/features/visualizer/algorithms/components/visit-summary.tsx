import { useMemo } from "react";

import { useStore } from "../../hooks/use-store";

import { ClickableNodeLabel } from "./clickable-node-label";
import { percent } from "./percent";
import { Stat } from "./reach-summary";
import { countVisits } from "./visit-counts";

const TOP_VISITED = 20;

/**
 * Beside the step table of a random walk: how much of the graph the walk
 * covered and which nodes it kept coming back to.
 */
export function VisitSummary({
  source,
  path,
  className,
}: {
  source: string;
  path: readonly { to: string }[];
  className?: string;
}) {
  const { database } = useStore();
  const graphSize = database.graph.nodes.length;
  const { counts, positions } = useMemo(
    () => countVisits(source, path),
    [source, path]
  );
  const top = counts.slice(0, TOP_VISITED);
  const most = top[0]?.[1] ?? 1;
  const distinct = counts.length;

  return (
    <aside aria-label="Visit summary" className={className}>
      <div className="grid grid-cols-2 gap-2">
        <Stat
          label="Distinct nodes"
          value={distinct.toLocaleString()}
          note={`${percent(graphSize > 0 ? distinct / graphSize : 0)} of the graph`}
        />
        <Stat
          label="Revisits"
          value={percent(
            positions > 0 ? (positions - distinct) / positions : 0
          )}
          note="of all positions"
        />
      </div>
      <div className="min-h-0 overflow-auto rounded-md border border-border p-3">
        <p className="mb-2 font-medium text-typography-primary">Most visited</p>
        <div className="space-y-1.5">
          {top.map(([label, count]) => (
            <div
              key={label}
              className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_2.5rem] items-center gap-2"
            >
              <ClickableNodeLabel label={label} className="truncate" />
              <span className="h-2 overflow-hidden rounded-full bg-neutral-low">
                <span
                  className="block h-full rounded-full bg-primary/70"
                  style={{ width: `${(count / most) * 100}%` }}
                />
              </span>
              <span className="text-right tabular-nums">{count}</span>
            </div>
          ))}
        </div>
        {counts.length > top.length && (
          <p className="mt-2 text-typography-tertiary">
            +{(counts.length - top.length).toLocaleString()} more nodes
          </p>
        )}
      </div>
    </aside>
  );
}
