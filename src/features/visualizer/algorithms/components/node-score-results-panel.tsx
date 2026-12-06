import { useMemo, useState } from "react";
import { useDynamicRowHeight, type RowComponentProps } from "react-window";

import { OUTPUT_TABLE_CAP } from "../../result-caps";

import { selectTopKIndices } from "./select-top-k";
import { ClickableNodeLabel } from "./clickable-node-label";
import { ResultsSearchInput } from "./results-search-input";
import { VirtualizedListPanel } from "./virtualized-list-panel";

export type NodeScoreItem = {
  node: string;
  score: number;
};

type RankedItem = NodeScoreItem & { rank: number };

export function NodeScoreResultsPanel({
  items,
  title,
  scoreHeader = "Score",
  showRank = true,
  formatScore = (score: number) => score.toFixed(2),
  searchPlaceholder = "Search nodes...",
  totalCount,
}: {
  items: NodeScoreItem[];
  title: string;
  scoreHeader?: string;
  showRank?: boolean;
  formatScore?: (score: number) => string;
  searchPlaceholder?: string;
  /** Full population when `items` is already a capped table. */
  totalCount?: number;
}) {
  const [search, setSearch] = useState("");

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 44,
  });

  const ranked = useMemo<RankedItem[]>(() => {
    const indices = selectTopKIndices(
      items.length,
      OUTPUT_TABLE_CAP,
      (index) => items[index].score
    );
    return indices.map((itemIndex, rank) => ({
      ...items[itemIndex],
      rank: rank + 1,
    }));
  }, [items]);

  const maxScore = useMemo(
    () => ranked.reduce((max, item) => Math.max(max, item.score), 0),
    [ranked]
  );

  const population = totalCount ?? items.length;
  const truncated = population > ranked.length;

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return ranked;
    return ranked.filter((item) => item.node.toLowerCase().includes(query));
  }, [ranked, search]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 border-t border-t-border pt-3 isolate">
      <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="shrink-0 font-semibold">
          {title}
          {truncated ? (
            <span className="ml-2 text-sm font-normal text-typography-secondary">
              Showing {ranked.length} of {population}
            </span>
          ) : null}
        </h3>
        <ResultsSearchInput
          value={search}
          onChange={setSearch}
          placeholder={searchPlaceholder}
          resultCount={filtered.length}
          totalCount={ranked.length}
          className="sm:max-w-64 sm:flex-none"
        />
      </div>
      {truncated ? (
        <p className="shrink-0 text-xs text-typography-secondary">
          Search filters these {ranked.length} rows only.
        </p>
      ) : null}
      {filtered.length === 0 ? (
        <p className="text-sm text-typography-secondary">
          {ranked.length === 0 ? "No results." : "No nodes match your search."}
        </p>
      ) : (
        <VirtualizedListPanel
          rowComponent={NodeScoreRow}
          rowCount={filtered.length + 1}
          rowHeight={rowHeight}
          rowProps={{
            items: filtered,
            maxScore,
            showRank,
            scoreHeader,
            formatScore,
          }}
        />
      )}
    </div>
  );
}

function NodeScoreRow({
  index,
  style,
  items,
  showRank,
  scoreHeader,
  formatScore,
  maxScore,
}: RowComponentProps<{
  items: RankedItem[];
  maxScore: number;
  showRank: boolean;
  scoreHeader: string;
  formatScore: (score: number) => string;
}>) {
  // Node, then the score as a bar across the remaining width.
  const columns = showRank
    ? "4.5rem minmax(10rem, 1fr) minmax(0, 2fr)"
    : "minmax(10rem, 1fr) minmax(0, 2fr)";
  const rowStyle = { ...style, gridTemplateColumns: columns };

  if (index === 0) {
    return (
      <div
        className="grid bg-tabdock text-sm font-medium text-typography-secondary"
        style={rowStyle}
      >
        {showRank && <span className="px-3 py-1.5 text-right">Rank</span>}
        <span className="px-3 py-1.5">Node</span>
        <span className="px-3 py-1.5">{scoreHeader}</span>
      </div>
    );
  }

  const item = items[index - 1];
  return (
    <div className="grid text-base not-odd:bg-neutral-low/50" style={rowStyle}>
      {showRank && (
        <span className="px-3 py-1.5 text-right tabular-nums text-typography-secondary">
          {item.rank}
        </span>
      )}
      <span className="min-w-0 px-3 py-1.5">
        <ClickableNodeLabel label={item.node} className="block w-full" />
      </span>
      <span className="flex min-w-0 items-center gap-3 px-3 py-1.5">
        <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-neutral-low">
          <span
            className="block h-full rounded-full bg-primary/70"
            style={{
              width: `${maxScore > 0 ? Math.max(0, (item.score / maxScore) * 100) : 0}%`,
            }}
          />
        </span>
        <span className="w-20 shrink-0 text-right tabular-nums">
          {formatScore(item.score)}
        </span>
      </span>
    </div>
  );
}
