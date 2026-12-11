import { useState } from "react";
import type { RowComponentProps } from "react-window";

import { ClickableNodeLabel } from "./clickable-node-label";
import { VirtualizedListPanel } from "./virtualized-list-panel";

import type { TriangleCountOutputData } from "~/igraph/algorithms/Community/IgraphTriangles";
import { cn } from "~/lib/utils";

type Triangle = TriangleCountOutputData["triangles"][number];

const ROW_HEIGHT = 44;

export type TriangleIndex = {
  /** Nodes by the number of triangles they are in, most first. */
  ranked: { label: string; count: number }[];
  /** Triangle positions per node. */
  byNode: Map<string, number[]>;
};

export function indexTriangles(triangles: readonly Triangle[]): TriangleIndex {
  const byNode = new Map<string, number[]>();
  triangles.forEach((t, i) => {
    for (const label of [t.node1, t.node2, t.node3]) {
      let list = byNode.get(label);
      if (!list) byNode.set(label, (list = []));
      list.push(i);
    }
  });
  const ranked = [...byNode.entries()]
    .map(([label, list]) => ({ label, count: list.length }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return { ranked, byNode };
}

/**
 * Nodes ranked by how many triangles they close on the left; the triangles
 * of the selected node, as the other two corners, on the right.
 */
export function TriangleView({
  triangles,
  index,
}: {
  triangles: readonly Triangle[];
  index: TriangleIndex;
}) {
  const [selected, setSelected] = useState(0);
  const node = index.ranked[selected];
  const most = index.ranked[0]?.count ?? 1;
  const own = node ? (index.byNode.get(node.label) ?? []) : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 isolate lg:flex-row lg:gap-4">
      <div className="flex h-48 shrink-0 flex-col gap-2 lg:h-auto lg:w-[28rem]">
        <div className="flex items-baseline justify-between">
          <h3 className="font-semibold">Nodes by triangles</h3>
          <span className="text-sm text-typography-secondary">
            {index.ranked.length.toLocaleString()} nodes
          </span>
        </div>
        <VirtualizedListPanel
          rowComponent={NodeRowComponent}
          rowCount={index.ranked.length}
          rowHeight={ROW_HEIGHT}
          rowProps={{
            ranked: index.ranked,
            selected,
            onSelect: setSelected,
            most,
          }}
        />
      </div>
      {node && (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h3 className="flex items-center gap-1.5 font-semibold">
              Triangles with
              <ClickableNodeLabel label={node.label} variant="inline" />
            </h3>
            <span className="text-sm text-typography-secondary">
              {node.count.toLocaleString()} · each row is the other two corners
            </span>
          </div>
          <VirtualizedListPanel
            key={node.label}
            rowComponent={TriangleRowComponent}
            rowCount={own.length}
            rowHeight={ROW_HEIGHT}
            rowProps={{ triangles, own, label: node.label }}
          />
        </div>
      )}
    </div>
  );
}

function NodeRowComponent({
  index,
  style,
  ranked,
  selected,
  onSelect,
  most,
}: RowComponentProps<{
  ranked: TriangleIndex["ranked"];
  selected: number;
  onSelect: (index: number) => void;
  most: number;
}>) {
  const { label, count } = ranked[index];
  const isSelected = index === selected;
  return (
    <div style={style} className="px-1 py-0.5">
      <button
        type="button"
        onClick={() => onSelect(index)}
        aria-pressed={isSelected}
        title={label}
        className={cn(
          "grid h-full w-full cursor-pointer grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,0.8fr)_3.5rem] items-center gap-2 rounded-md px-2 text-left text-base",
          isSelected ? "bg-primary-low text-primary" : "hover:bg-neutral-low/60"
        )}
      >
        <span className="text-sm tabular-nums text-typography-secondary">
          {index + 1}
        </span>
        <span className="truncate font-medium">{label}</span>
        <span className="h-2.5 overflow-hidden rounded-full bg-neutral-low">
          <span
            className="block h-full rounded-full bg-primary/70"
            style={{ width: `${Math.max(2, (count / most) * 100)}%` }}
          />
        </span>
        <span className="text-right tabular-nums">
          {count.toLocaleString()}
        </span>
      </button>
    </div>
  );
}

function TriangleRowComponent({
  index,
  style,
  triangles,
  own,
  label,
}: RowComponentProps<{
  triangles: readonly Triangle[];
  own: number[];
  label: string;
}>) {
  const t = triangles[own[index]];
  const others = [t.node1, t.node2, t.node3].filter((n) => n !== label);
  return (
    <div
      style={style}
      className="flex items-center gap-2 border-b border-border/50 px-3 text-base"
    >
      <span className="w-12 shrink-0 text-sm tabular-nums text-typography-secondary">
        #{t.id}
      </span>
      {others.map((other, i) => (
        <span key={other} className="flex min-w-0 items-center gap-2">
          {i > 0 && <span className="text-typography-tertiary">·</span>}
          <ClickableNodeLabel label={other} variant="chip" />
        </span>
      ))}
    </div>
  );
}
