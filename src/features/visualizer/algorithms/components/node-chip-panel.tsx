import { useMemo, useState, type ReactNode } from "react";

import { ClickableNodeLabel } from "./clickable-node-label";

import { Button } from "~/components/ui/button";

/** Chips rendered per page; one group can hold thousands of nodes. */
const PAGE_SIZE = 300;
/** Below this many nodes a filter box only adds clutter. */
const FILTER_MIN_NODES = 20;

/**
 * The detail side of a list-and-detail output: a title line and the nodes of
 * one group as wrapped chips, with a filter and paging for large groups.
 * Remount it (key) when the group changes, so the filter and page reset.
 */
export function NodeChipPanel({
  title,
  subtitle,
  nodes,
  note,
  numbered = false,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  nodes: readonly string[];
  /** Shown under the chips, e.g. when only part of the group was kept. */
  note?: ReactNode;
  /** Show each node's position, for ordered lists. */
  numbered?: boolean;
}) {
  const [filter, setFilter] = useState("");
  const [shown, setShown] = useState(PAGE_SIZE);

  // Positions into `nodes`, so a filtered ordered list keeps its numbers.
  const matches = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const all = nodes.map((_, i) => i);
    if (!needle) return all;
    return all.filter((i) => nodes[i].toLowerCase().includes(needle));
  }, [nodes, filter]);

  const visible = matches.slice(0, shown);
  const remaining = matches.length - visible.length;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="font-semibold">{title}</h3>
        {subtitle && (
          <span className="text-sm text-typography-secondary">{subtitle}</span>
        )}
        {nodes.length > FILTER_MIN_NODES && (
          <input
            type="search"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setShown(PAGE_SIZE);
            }}
            placeholder="Filter nodes"
            aria-label="Filter nodes"
            className="ml-auto h-8 w-56 rounded-md border border-border bg-transparent px-2.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-outline"
          />
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border p-2">
        {matches.length === 0 ? (
          <p className="p-1 text-sm text-typography-secondary">
            No node matches “{filter}”.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {visible.map((i) =>
              numbered ? (
                <span key={i} className="flex items-center gap-1">
                  <span className="text-xs tabular-nums text-typography-tertiary">
                    {i + 1}
                  </span>
                  <ClickableNodeLabel label={nodes[i]} variant="chip" />
                </span>
              ) : (
                <ClickableNodeLabel
                  key={`${i}-${nodes[i]}`}
                  label={nodes[i]}
                  variant="chip"
                />
              )
            )}
            {remaining > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShown((n) => n + PAGE_SIZE)}
              >
                Show {Math.min(PAGE_SIZE, remaining)} more of{" "}
                {remaining.toLocaleString()}
              </Button>
            )}
          </div>
        )}
        {note && (
          <p className="mt-2 px-1 text-sm text-typography-secondary">{note}</p>
        )}
      </div>
    </div>
  );
}
