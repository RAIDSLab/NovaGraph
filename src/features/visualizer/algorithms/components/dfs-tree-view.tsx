import { ChevronRight } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { useDynamicRowHeight, type RowComponentProps } from "react-window";

import { ClickableNodeLabel } from "./clickable-node-label";
import {
  allExpanded,
  defaultExpanded,
  visibleRows,
  type DfsTree,
  type DfsTreeRow,
} from "./dfs-tree";
import { VirtualizedListPanel } from "./virtualized-list-panel";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

/** Leaf chips shown before a "Show all" button. */
const LEAF_PREVIEW = 60;
/** Indentation stops growing past this level; the depth column still counts. */
const MAX_INDENT = 10;

type TreeRowProps = {
  tree: DfsTree;
  rows: DfsTreeRow[];
  expanded: ReadonlySet<number>;
  toggle: (id: number) => void;
  openLeaves: ReadonlySet<number>;
  showAllLeaves: (id: number) => void;
};

export function DfsTreeView({ tree }: { tree: DfsTree }) {
  const [expanded, setExpanded] = useState(() => defaultExpanded(tree));
  const [openLeaves, setOpenLeaves] = useState<ReadonlySet<number>>(
    () => new Set()
  );
  const rows = useMemo(() => visibleRows(tree, expanded), [tree, expanded]);

  // Row heights are cached by index, so reset them when the rows change.
  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 40,
    key: `${rows.length}-${openLeaves.size}`,
  });

  const toggle = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const showAllLeaves = (id: number) =>
    setOpenLeaves((prev) => new Set(prev).add(id));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 isolate">
      <div className="flex items-center gap-3">
        <h3 className="shrink-0 font-semibold">DFS tree</h3>
        <span className="text-sm text-typography-secondary">
          Branches first, then leaves. A path row is a chain with no branching.
        </span>
        <div className="ml-auto flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExpanded(allExpanded(tree))}
          >
            Expand all
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setExpanded(new Set())}
          >
            Collapse all
          </Button>
        </div>
      </div>
      <VirtualizedListPanel
        rowComponent={TreeRowComponent}
        rowCount={rows.length + 1}
        rowHeight={rowHeight}
        rowProps={{ tree, rows, expanded, toggle, openLeaves, showAllLeaves }}
      />
    </div>
  );
}

function depthLabel(tree: DfsTree, row: DfsTreeRow): string {
  const first = tree.depth[row.nodes[0]];
  if (row.kind === "leaves" || row.nodes.length === 1) return String(first);
  return `${first}–${first + row.nodes.length - 1}`;
}

function TreeRowComponent({
  index,
  style,
  tree,
  rows,
  expanded,
  toggle,
  openLeaves,
  showAllLeaves,
}: RowComponentProps<TreeRowProps>) {
  if (index === 0) {
    return (
      <div
        className="flex bg-tabdock text-sm font-medium text-typography-secondary"
        style={style}
      >
        <span className="w-20 shrink-0 px-3 py-1.5">Depth</span>
        <span className="px-3 py-1.5">Nodes</span>
      </div>
    );
  }

  const row = rows[index - 1];
  const indent = Math.min(row.level, MAX_INDENT);
  const isOpen = row.kind === "chain" && expanded.has(row.id);

  return (
    <div
      className="flex border-b border-border/50 text-base hover:bg-neutral-low/40"
      style={style}
    >
      <span className="w-20 shrink-0 px-3 py-2 text-sm tabular-nums text-typography-secondary">
        {depthLabel(tree, row)}
      </span>
      <div className="flex min-w-0 flex-1 pr-3">
        {Array.from({ length: indent }, (_, i) => (
          <span
            key={i}
            aria-hidden
            className="w-5 shrink-0 self-stretch border-l border-border"
          />
        ))}
        {row.kind === "chain" && row.expandable ? (
          <button
            type="button"
            onClick={() => toggle(row.id)}
            aria-expanded={isOpen}
            aria-label={isOpen ? "Collapse" : "Expand"}
            className="mt-1.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-typography-secondary hover:bg-neutral-low"
          >
            <ChevronRight
              className={cn(
                "size-4 transition-transform",
                isOpen && "rotate-90"
              )}
            />
          </button>
        ) : (
          <span className="w-6 shrink-0" />
        )}
        {row.kind === "chain" ? (
          <ChainRow tree={tree} row={row} />
        ) : (
          <LeavesRow
            tree={tree}
            row={row}
            showAll={openLeaves.has(row.id)}
            onShowAll={() => showAllLeaves(row.id)}
          />
        )}
      </div>
    </div>
  );
}

function ChainRow({
  tree,
  row,
}: {
  tree: DfsTree;
  row: Extract<DfsTreeRow, { kind: "chain" }>;
}) {
  const tail = row.nodes[row.nodes.length - 1];
  const below = tree.size[tail] - 1;
  return (
    <div className="flex min-w-0 flex-1 items-start gap-3 py-1.5 pl-1">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {row.nodes.map((node, i) => (
          <Fragment key={node}>
            {i > 0 && <span className="text-typography-tertiary">→</span>}
            <ClickableNodeLabel label={tree.labels[node]} variant="chip" />
          </Fragment>
        ))}
      </div>
      {below > 0 && (
        <span className="shrink-0 pt-1 text-sm tabular-nums text-typography-secondary">
          {below} below
        </span>
      )}
    </div>
  );
}

function LeavesRow({
  tree,
  row,
  showAll,
  onShowAll,
}: {
  tree: DfsTree;
  row: Extract<DfsTreeRow, { kind: "leaves" }>;
  showAll: boolean;
  onShowAll: () => void;
}) {
  const shown = showAll ? row.nodes : row.nodes.slice(0, LEAF_PREVIEW);
  const hidden = row.nodes.length - shown.length;
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 py-1.5 pl-1">
      <span className="mr-1 text-sm text-typography-secondary">
        {row.nodes.length} {row.nodes.length === 1 ? "leaf" : "leaves"}
      </span>
      {shown.map((node) => (
        <ClickableNodeLabel
          key={node}
          label={tree.labels[node]}
          variant="chip"
          className="bg-neutral-low hover:bg-neutral-low/70"
        />
      ))}
      {hidden > 0 && (
        <Button variant="ghost" size="sm" onClick={onShowAll}>
          Show all {row.nodes.length}
        </Button>
      )}
    </div>
  );
}
