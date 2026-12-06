import type { CSSProperties, ReactNode } from "react";

import { ClickableNodeLabel } from "./clickable-node-label";

import { cn } from "~/lib/utils";

/** First column, hops, optional weight, then the path takes the rest. */
const columns = (showWeight: boolean) =>
  showWeight
    ? "minmax(10rem, 1fr) 5rem 7rem minmax(0, 2fr)"
    : "minmax(10rem, 1fr) 5rem minmax(0, 2fr)";

const cell = "flex min-w-0 items-center px-3";

export function PathTableHeader({
  style,
  first,
  showWeight,
}: {
  style: CSSProperties;
  first: string;
  showWeight: boolean;
}) {
  return (
    <div
      style={{ ...style, gridTemplateColumns: columns(showWeight) }}
      className="grid bg-tabdock text-sm font-medium text-typography-secondary"
    >
      <span className={cell}>{first}</span>
      <span className={cn(cell, "justify-end")}>Hops</span>
      {showWeight && <span className={cn(cell, "justify-end")}>Weight</span>}
      <span className={cell}>Shortest path</span>
    </div>
  );
}

/**
 * One path: `first` is the target or rank, hops are edges (nodes - 1), and
 * the nodes are chips that jump to them on the canvas.
 */
export function PathTableRow({
  style,
  first,
  path,
  weight,
  showWeight,
}: {
  style: CSSProperties;
  first: ReactNode;
  path: string[];
  weight?: number;
  showWeight: boolean;
}) {
  return (
    <div
      style={{ ...style, gridTemplateColumns: columns(showWeight) }}
      className="grid text-base not-odd:bg-neutral-low/50"
    >
      <span className={cn(cell, "font-medium")}>{first}</span>
      <span className={cn(cell, "justify-end tabular-nums")}>
        {Math.max(0, path.length - 1)}
      </span>
      {showWeight && (
        <span className={cn(cell, "justify-end tabular-nums")}>
          {weight !== undefined ? weight.toFixed(2) : "—"}
        </span>
      )}
      <span className={cn(cell, "gap-1.5 overflow-x-auto py-1")}>
        {path.map((node, i) => (
          <span
            key={`${i}-${node}`}
            className="flex shrink-0 items-center gap-1.5"
          >
            {i > 0 && <span className="text-typography-tertiary">→</span>}
            <ClickableNodeLabel
              label={node}
              variant="chip"
              className="text-nowrap"
            />
          </span>
        ))}
      </span>
    </div>
  );
}
