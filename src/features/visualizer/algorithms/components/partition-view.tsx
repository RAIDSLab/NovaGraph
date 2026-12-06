import { useMemo, useState } from "react";
import type { RowComponentProps } from "react-window";

import { NodeChipPanel } from "./node-chip-panel";
import { percent } from "./percent";
import { VirtualizedListPanel } from "./virtualized-list-panel";

import type { CommunityGroup } from "~/igraph/utils/denseResult";
import { rainbowRgba } from "~/features/visualizer/renderer/lib/color-lut";
import { cn } from "~/lib/utils";

const ROW_HEIGHT = 44;

export type PartitionRow =
  | { kind: "group"; group: CommunityGroup }
  | { kind: "singles"; members: string[]; count: number };

/**
 * Groups largest first. Single-node groups share one row at the end, since a
 * sparse graph can have hundreds of them next to one giant group.
 */
export function partitionRows(groups: readonly CommunityGroup[]): {
  rows: PartitionRow[];
  totalNodes: number;
  singles: number;
} {
  const multi: CommunityGroup[] = [];
  const singles: CommunityGroup[] = [];
  let totalNodes = 0;
  for (const group of groups) {
    totalNodes += group.size;
    if (group.size === 1) singles.push(group);
    else multi.push(group);
  }
  multi.sort((a, b) => b.size - a.size || a.id - b.id);

  const rows: PartitionRow[] = multi.map((group) => ({ kind: "group", group }));
  if (singles.length === 1) {
    rows.push({ kind: "group", group: singles[0] });
  } else if (singles.length > 1) {
    rows.push({
      kind: "singles",
      members: singles.flatMap((group) => group.members),
      count: singles.length,
    });
  }
  return { rows, totalNodes, singles: singles.length };
}

type Noun = { one: string; many: string };

/** Negative ids mean "no group" (e.g. nodes a custom algorithm left out). */
const groupName = (title: string, id: number) =>
  id < 0 ? "No group" : `${title} ${id}`;

const swatch = (id: number) => {
  if (id < 0) return "var(--color-typography-tertiary)";
  const [r, g, b] = rainbowRgba(id);
  return `rgb(${r} ${g} ${b})`;
};

/** Count, largest group and single-node groups, plus algorithm scores. */
export function PartitionStats({
  groups,
  noun,
  extra = [],
}: {
  groups: readonly CommunityGroup[];
  noun: Noun;
  extra?: [string, string][];
}) {
  const { rows, totalNodes, singles } = useMemo(
    () => partitionRows(groups),
    [groups]
  );
  const first = rows[0];
  const largest = first?.kind === "group" ? first.group.size : 1;

  const stats: [string, string][] = [
    ...extra,
    [capitalize(noun.many), groups.length.toLocaleString()],
    [
      `Largest ${noun.one}`,
      `${largest.toLocaleString()} nodes (${percent(totalNodes > 0 ? largest / totalNodes : 0)})`,
    ],
  ];
  if (singles > 0) stats.push(["Single nodes", singles.toLocaleString()]);

  return (
    <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
      {stats.map(([name, value]) => (
        <div key={name} className="flex min-w-0 items-baseline gap-1.5">
          <span className="text-typography-secondary">{name}:</span>
          <span className="min-w-0 font-medium text-typography-primary break-words">
            {value}
          </span>
        </div>
      ))}
    </div>
  );
}

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Groups on the left (canvas colour, size bar, share of nodes), the members
 * of the selected group on the right.
 */
export function PartitionView({
  groups,
  noun,
}: {
  groups: readonly CommunityGroup[];
  noun: Noun;
}) {
  const { rows, totalNodes } = useMemo(() => partitionRows(groups), [groups]);
  const [selected, setSelected] = useState(0);
  const largest = rows.reduce(
    (max, row) => Math.max(max, row.kind === "group" ? row.group.size : 1),
    1
  );

  if (rows.length === 0) {
    return (
      <p className="text-sm text-typography-secondary">No {noun.many} found.</p>
    );
  }

  const row = rows[Math.min(selected, rows.length - 1)];
  const title = capitalize(noun.one);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 isolate lg:flex-row lg:gap-4">
      <div className="flex h-48 shrink-0 flex-col gap-2 lg:h-auto lg:w-96">
        <div className="flex items-baseline justify-between">
          <h3 className="font-semibold">{capitalize(noun.many)}</h3>
          <span className="text-sm text-typography-secondary">
            largest first
          </span>
        </div>
        <VirtualizedListPanel
          rowComponent={GroupRowComponent}
          rowCount={rows.length}
          rowHeight={ROW_HEIGHT}
          rowProps={{
            rows,
            selected,
            onSelect: setSelected,
            largest,
            totalNodes,
            title,
          }}
        />
      </div>
      {row.kind === "group" ? (
        <NodeChipPanel
          key={`g${row.group.id}`}
          title={
            <span className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-3 rounded-full"
                style={{ background: swatch(row.group.id) }}
              />
              {groupName(title, row.group.id)}
            </span>
          }
          subtitle={`${row.group.size.toLocaleString()} ${row.group.size === 1 ? "node" : "nodes"} · ${percent(totalNodes > 0 ? row.group.size / totalNodes : 0)} of the graph`}
          nodes={row.group.members}
          note={
            row.group.truncated
              ? `Listing the first ${row.group.members.length.toLocaleString()} of ${row.group.size.toLocaleString()} members; the canvas colours all of them.`
              : undefined
          }
        />
      ) : (
        <NodeChipPanel
          key="singles"
          title="Single nodes"
          subtitle={`${row.count.toLocaleString()} ${noun.many} with one node each`}
          nodes={row.members}
        />
      )}
    </div>
  );
}

function GroupRowComponent({
  index,
  style,
  rows,
  selected,
  onSelect,
  largest,
  totalNodes,
  title,
}: RowComponentProps<{
  rows: PartitionRow[];
  selected: number;
  onSelect: (index: number) => void;
  largest: number;
  totalNodes: number;
  title: string;
}>) {
  const row = rows[index];
  const isSelected = index === selected;
  const size = row.kind === "group" ? row.group.size : row.count;
  return (
    <div style={style} className="px-1 py-0.5">
      <button
        type="button"
        onClick={() => onSelect(index)}
        aria-pressed={isSelected}
        className={cn(
          "grid h-full w-full cursor-pointer grid-cols-[0.75rem_6.5rem_minmax(0,1fr)_4.5rem] items-center gap-2 rounded-md px-2 text-left text-base",
          isSelected ? "bg-primary-low text-primary" : "hover:bg-neutral-low/60"
        )}
      >
        {row.kind === "group" ? (
          <>
            <span
              aria-hidden
              className="size-3 rounded-full"
              style={{ background: swatch(row.group.id) }}
            />
            <span className="truncate font-medium">
              {groupName(title, row.group.id)}
            </span>
            <span className="h-2.5 overflow-hidden rounded-full bg-neutral-low">
              <span
                className="block h-full rounded-full bg-primary/70"
                style={{
                  width: `${Math.max(2, (row.group.size / largest) * 100)}%`,
                }}
              />
            </span>
          </>
        ) : (
          <>
            <span aria-hidden className="size-3 rounded-full bg-neutral-low" />
            <span className="col-span-2 truncate font-medium">
              Single nodes ×{row.count.toLocaleString()}
            </span>
          </>
        )}
        <span
          className="text-right tabular-nums"
          title={`${percent(totalNodes > 0 ? size / totalNodes : 0)} of the graph`}
        >
          {size.toLocaleString()}
        </span>
      </button>
    </div>
  );
}
