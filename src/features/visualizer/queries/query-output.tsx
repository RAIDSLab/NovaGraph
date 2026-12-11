import { useMemo, useState } from "react";
import { observer } from "mobx-react-lite";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useDynamicRowHeight, type RowComponentProps } from "react-window";

import type { ExecuteQueryResult, GraphNode } from "../types";
import { AlgorithmOutputShell } from "../algorithms/components/algorithm-output-shell";
import { ClickableNodeLabel } from "../algorithms/components/clickable-node-label";
import { ResultsSearchInput } from "../algorithms/components/results-search-input";
import { VirtualizedListPanel } from "../algorithms/components/virtualized-list-panel";
import { useStore } from "../hooks/use-store";
import { nodeDisplayLabel } from "../layer-slice";

import {
  parseQueryRows,
  stringifyQueryCell,
  stringifyQueryValue,
  type ClassifiedCell,
  type NodesQueryCell,
  type ParsedQueryRow,
  type ParsedQueryRows,
} from "./parse-query-rows";
import {
  COLUMN_TRACK,
  columnKind,
  numberRange,
  numericValue,
  singleValue,
  sortRows,
  type ColumnKind,
  type SortState,
} from "./query-table";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import type {
  ErrorQueryResult,
  SuccessQueryResult,
} from "~/kuzu/helpers/KuzuQueryResultExtractor.types";

type ResultViewMode = "table" | "json";

/** Nodes of a path or list cell shown before "+N more". */
const MAX_CELL_NODES = 8;

function stringifySafe(v: unknown) {
  return JSON.stringify(
    v,
    (_, val) => (typeof val === "bigint" ? String(val) : val),
    2
  );
}

export default observer(function QueryOutput({
  data,
}: {
  data: ExecuteQueryResult;
}) {
  const { successQueries, failedQueries, success, message } = data;
  const { database } = useStore();
  const nodesMap = database.graph.nodesMap;

  const parsedResults: ParsedQueryRows[] = useMemo(
    () =>
      (successQueries ?? []).map((query: SuccessQueryResult) =>
        parseQueryRows(query.objects)
      ),
    [successQueries]
  );

  // Statements run in order; the last one is usually the one that matters.
  const [selected, setSelected] = useState<number | null>(null);
  const active = Math.min(
    selected ?? parsedResults.length - 1,
    parsedResults.length - 1
  );
  const parsed = parsedResults[active];
  const failedCount = failedQueries?.length ?? 0;

  const summary = parsed
    ? [
        plural(parsed.rows.length, "row"),
        plural(parsed.uniqueNodeCount, "node"),
        plural(parsed.uniqueEdgeCount, "edge"),
      ].join(" · ")
    : "";

  return (
    <AlgorithmOutputShell
      header={
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <p
            className={cn(
              "font-medium text-sm",
              success ? "text-positive" : "text-critical"
            )}
          >
            {success ? "✓" : "✗"} {message}
          </p>
          {summary && (
            <p className="text-sm text-typography-secondary">{summary}</p>
          )}
        </div>
      }
      body={
        <div className="flex min-h-0 flex-1 flex-col gap-3 pt-1">
          {failedCount > 0 && (
            <div className="flex max-h-48 shrink-0 flex-col gap-2">
              <h3 className="shrink-0 font-semibold text-critical">
                Failed {failedCount === 1 ? "statement" : "statements"} (
                {failedCount})
              </h3>
              <VirtualizedListPanel
                rowComponent={FailedQueryRowComponent}
                rowCount={failedCount}
                rowHeight={64}
                rowProps={{ failedQueries: failedQueries ?? [] }}
                containerClassName="border-0"
              />
            </div>
          )}

          {successQueries && successQueries.length > 1 && (
            <div
              role="tablist"
              aria-label="Statement results"
              className="flex shrink-0 flex-wrap gap-1"
            >
              {successQueries.map(
                (query: SuccessQueryResult, index: number) => (
                  <Button
                    key={index}
                    role="tab"
                    aria-selected={index === active}
                    size="sm"
                    variant="ghost"
                    className={cn(
                      "h-8",
                      index === active && "bg-primary-low text-primary"
                    )}
                    onClick={() => setSelected(index)}
                  >
                    Result {index + 1}
                    <span className="text-typography-secondary">
                      {query.objects.length}
                    </span>
                  </Button>
                )
              )}
            </div>
          )}

          {successQueries && parsed && (
            <SuccessResultPanel
              key={active}
              query={successQueries[active]}
              parsed={parsed}
              nodesMap={nodesMap}
            />
          )}
        </div>
      }
    />
  );
});

const plural = (count: number, noun: string) =>
  `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

function FailedQueryRowComponent({
  index,
  style,
  failedQueries,
}: RowComponentProps<{ failedQueries: ErrorQueryResult[] }>) {
  const query = failedQueries[index];
  return (
    <div
      key={index}
      style={style}
      className="bg-critical/10 border border-critical/20 rounded-md p-3 not-first:pt-4"
    >
      <p className="small-body text-critical">{query.message}</p>
    </div>
  );
}

function SuccessResultPanel({
  query,
  parsed,
  nodesMap,
}: {
  query: SuccessQueryResult;
  parsed: ParsedQueryRows;
  nodesMap: Map<string, GraphNode>;
}) {
  const [viewMode, setViewMode] = useState<ResultViewMode>("table");
  const [search, setSearch] = useState("");

  const filteredRows = useMemo(() => {
    const queryText = search.trim().toLowerCase();
    if (!queryText) return parsed.rows;
    return parsed.rows.filter((row) =>
      parsed.columns.some((column) =>
        stringifyQueryCell(row[column]).toLowerCase().includes(queryText)
      )
    );
  }, [parsed.columns, parsed.rows, search]);

  const single = singleValue(parsed.columns, parsed.rows);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div className="flex gap-1">
          {(["table", "json"] as const).map((mode) => (
            <Button
              key={mode}
              type="button"
              size="sm"
              variant="ghost"
              className={cn(
                "h-8",
                viewMode === mode && "bg-primary-low text-primary"
              )}
              onClick={() => setViewMode(mode)}
            >
              {mode === "table" ? "Table" : "Raw JSON"}
            </Button>
          ))}
        </div>
        {viewMode === "table" && !single && parsed.rows.length > 1 && (
          <ResultsSearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search results..."
            resultCount={filteredRows.length}
            totalCount={parsed.rows.length}
            className="ml-auto w-full sm:w-64"
          />
        )}
      </div>

      {viewMode === "json" ? (
        <div className="min-h-0 flex-1 overflow-auto bg-neutral-low rounded-md p-3">
          <JsonViewer objects={query.objects} />
        </div>
      ) : query.objects.length === 0 ? (
        <p className="text-sm text-typography-secondary">
          The query matched nothing, so there are no rows.
        </p>
      ) : single ? (
        <div className="inline-flex flex-col self-start rounded-md border border-border px-5 py-3">
          <span className="text-sm text-typography-secondary">
            {single.column}
          </span>
          <span className="text-4xl font-semibold tabular-nums text-typography-primary">
            {formatScalar(single.cell)}
          </span>
        </div>
      ) : filteredRows.length === 0 ? (
        <p className="text-sm text-typography-secondary">
          No rows match your search.
        </p>
      ) : (
        <QueryResultTable
          columns={parsed.columns}
          allRows={parsed.rows}
          rows={filteredRows}
          nodesMap={nodesMap}
        />
      )}
    </div>
  );
}

function formatScalar(cell: ClassifiedCell): string {
  const number = numericValue(cell);
  if (number !== null) {
    return Number.isInteger(number)
      ? number.toLocaleString()
      : number.toLocaleString(undefined, { maximumFractionDigits: 4 });
  }
  const text = cell.kind === "scalar" ? stringifyQueryValue(cell.value) : "";
  return text === "" ? "—" : text;
}

type ColumnInfo = {
  name: string;
  kind: ColumnKind;
  range: [number, number] | null;
};

function QueryResultTable({
  columns,
  allRows,
  rows,
  nodesMap,
}: {
  columns: string[];
  /** Every row, so column kinds and bar scales ignore the search filter. */
  allRows: ParsedQueryRow[];
  rows: ParsedQueryRow[];
  nodesMap: Map<string, GraphNode>;
}) {
  const [sort, setSort] = useState<SortState>(null);

  const info: ColumnInfo[] = useMemo(
    () =>
      columns.map((name) => {
        const kind = columnKind(name, allRows);
        return {
          name,
          kind,
          range: kind === "number" ? numberRange(name, allRows) : null,
        };
      }),
    [columns, allRows]
  );

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const kind = info.find((c) => c.name === sort.column)?.kind;
    const nameOf = (id: string) => {
      const node = nodesMap.get(id);
      return node ? nodeDisplayLabel(node) : id;
    };
    return sortRows(rows, sort, kind, nameOf);
  }, [rows, sort, info, nodesMap]);

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 44,
    key: `${sort?.column}-${sort?.direction}-${rows.length}`,
  });
  const gridTemplateColumns = info.map((c) => COLUMN_TRACK[c.kind]).join(" ");

  const toggleSort = (column: string) =>
    setSort((prev) => {
      if (prev?.column !== column) {
        // Numbers usually read best largest first.
        const kind = info.find((c) => c.name === column)?.kind;
        return { column, direction: kind === "number" ? "desc" : "asc" };
      }
      if (prev.direction === "desc") return { column, direction: "asc" };
      return null;
    });

  return (
    <VirtualizedListPanel
      rowComponent={QueryResultRowComponent}
      rowCount={sorted.length + 1}
      rowHeight={rowHeight}
      rowProps={{
        info,
        rows: sorted as ParsedQueryRow[],
        nodesMap,
        gridTemplateColumns,
        sort,
        toggleSort,
      }}
    />
  );
}

function QueryResultRowComponent({
  index,
  style,
  info,
  rows,
  nodesMap,
  gridTemplateColumns,
  sort,
  toggleSort,
}: RowComponentProps<{
  info: ColumnInfo[];
  rows: ParsedQueryRow[];
  nodesMap: Map<string, GraphNode>;
  gridTemplateColumns: string;
  sort: SortState;
  toggleSort: (column: string) => void;
}>) {
  const gridStyle = { ...style, display: "grid", gridTemplateColumns };

  if (index === 0) {
    return (
      <div className="bg-tabdock" style={gridStyle}>
        {info.map((column) => {
          const active = sort?.column === column.name;
          const Arrow = sort?.direction === "asc" ? ArrowUp : ArrowDown;
          return (
            <button
              key={column.name}
              type="button"
              onClick={() => toggleSort(column.name)}
              title={`Sort by ${column.name}`}
              aria-sort={
                active
                  ? sort?.direction === "asc"
                    ? "ascending"
                    : "descending"
                  : undefined
              }
              className={cn(
                "flex min-w-0 cursor-pointer items-center gap-1 px-3 py-1.5 text-sm font-semibold hover:text-primary",
                column.kind === "number" && "justify-end",
                active && "text-primary"
              )}
            >
              <span className="truncate">{column.name}</span>
              {active && <Arrow className="size-3.5 shrink-0" />}
            </button>
          );
        })}
      </div>
    );
  }

  const row = rows[index - 1];
  return (
    <div className="text-base not-odd:bg-neutral-low/50" style={gridStyle}>
      {info.map((column) => (
        <div key={column.name} className="flex min-w-0 items-center px-3 py-2">
          <QueryCellView
            cell={row[column.name]}
            column={column}
            nodesMap={nodesMap}
          />
        </div>
      ))}
    </div>
  );
}

function QueryCellView({
  cell,
  column,
  nodesMap,
}: {
  cell: ClassifiedCell;
  column: ColumnInfo;
  nodesMap: Map<string, GraphNode>;
}) {
  switch (cell.kind) {
    case "node":
      return (
        <ResolvedNodeLabel
          kuzuId={cell.kuzuId}
          fallbackLabel={cell.label}
          nodesMap={nodesMap}
        />
      );
    case "edge":
      return (
        <div className="flex min-w-0 items-center gap-1.5">
          <ResolvedNodeLabel
            kuzuId={cell.sourceId}
            nodesMap={nodesMap}
            variant="chip"
          />
          <span className="shrink-0 text-typography-secondary">→</span>
          <ResolvedNodeLabel
            kuzuId={cell.targetId}
            nodesMap={nodesMap}
            variant="chip"
          />
        </div>
      );
    case "nodes":
      return <NodesCellView cell={cell} nodesMap={nodesMap} />;
    case "scalar": {
      const number = numericValue(cell);
      if (number !== null && column.kind === "number") {
        return <NumberCell value={number} range={column.range} />;
      }
      const text = stringifyQueryValue(cell.value);
      return (
        <span className="block truncate" title={text || undefined}>
          {text === "" ? "—" : text}
        </span>
      );
    }
    case "json": {
      const text = stringifyQueryValue(cell.value);
      return (
        <span className="block truncate font-mono text-sm" title={text}>
          {text}
        </span>
      );
    }
  }
}

/** Right-aligned number with a bar scaled to the column's range. */
function NumberCell({
  value,
  range,
}: {
  value: number;
  range: [number, number] | null;
}) {
  const text = Number.isInteger(value)
    ? value.toLocaleString()
    : value.toLocaleString(undefined, { maximumFractionDigits: 4 });
  if (!range) {
    return <span className="ml-auto tabular-nums">{text}</span>;
  }
  // Bars start at zero when the column is all positive, else at its minimum.
  const low = Math.min(0, range[0]);
  const share = (value - low) / (range[1] - low);
  return (
    <div className="flex w-full min-w-0 items-center gap-2">
      <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-neutral-low">
        <span
          className="block h-full rounded-full bg-primary/70"
          style={{ width: `${Math.max(2, share * 100)}%` }}
        />
      </span>
      <span className="shrink-0 text-right tabular-nums">{text}</span>
    </div>
  );
}

/** A path as a chain of chips, or a node list separated by dots. */
function NodesCellView({
  cell,
  nodesMap,
}: {
  cell: NodesQueryCell;
  nodesMap: Map<string, GraphNode>;
}) {
  const shown = cell.nodes.slice(0, MAX_CELL_NODES);
  const hidden = cell.nodes.length - shown.length;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {shown.map((node, i) => (
        <span key={`${i}-${node.kuzuId}`} className="flex items-center gap-1">
          {i > 0 && (
            <span className="text-typography-tertiary">
              {cell.path ? "→" : "·"}
            </span>
          )}
          <ResolvedNodeLabel
            kuzuId={node.kuzuId}
            fallbackLabel={node.label}
            nodesMap={nodesMap}
            variant="chip"
          />
        </span>
      ))}
      {hidden > 0 && (
        <span className="text-sm text-typography-secondary">
          +{hidden} more
        </span>
      )}
      {cell.path && (
        <span className="ml-1 text-sm text-typography-tertiary">
          {cell.nodes.length - 1} hops
        </span>
      )}
    </div>
  );
}

function ResolvedNodeLabel({
  kuzuId,
  fallbackLabel,
  nodesMap,
  variant = "link",
}: {
  kuzuId: string;
  fallbackLabel?: string;
  nodesMap: Map<string, GraphNode>;
  variant?: "link" | "chip";
}) {
  const node = nodesMap.get(kuzuId);
  if (node) {
    return (
      <ClickableNodeLabel
        label={nodeDisplayLabel(node)}
        variant={variant}
        className={cn("block max-w-full", variant === "chip" && "px-2 py-0.5")}
      />
    );
  }

  const fallback = fallbackLabel ? `${fallbackLabel} ${kuzuId}` : kuzuId;
  return (
    <span className="block truncate text-typography-secondary" title={fallback}>
      {fallback}
    </span>
  );
}

function JsonViewer({ objects }: { objects: unknown[] }) {
  const MAX_SIZE = 100 * 1024; // 100 KB

  const { json, size } = useMemo(() => {
    const json = stringifySafe(objects);
    return { json, size: new Blob([json]).size };
  }, [objects]);

  const openInNewTab = () => {
    const blob = new Blob([stringifySafe(objects)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return size > MAX_SIZE ? (
    <Button variant="link" className="text-xs" size="sm" onClick={openInNewTab}>
      File is too big. Open JSON in new tab.
    </Button>
  ) : (
    <pre className="text-xs text-typography-primary whitespace-pre-wrap break-words">
      {json}
    </pre>
  );
}
