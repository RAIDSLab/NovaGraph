import { useMemo, useState } from "react";
import type { RowComponentProps } from "react-window";

import { NodeChipPanel } from "./node-chip-panel";
import { percent } from "./percent";
import { VirtualizedListPanel } from "./virtualized-list-panel";

import { cn } from "~/lib/utils";
import type { BFSOutputData } from "~/igraph/algorithms/PathFinding/IgraphBFS";

type Layer = BFSOutputData["layers"][number];

const LAYER_ROW_HEIGHT = 44;

/**
 * Layer list on the left (size bar and running share of the reached nodes),
 * the nodes of the selected layer on the right. One huge layer no longer
 * makes one giant table row.
 */
export function BfsLayersView({
  layers,
  nodesFound,
}: {
  layers: Layer[];
  nodesFound: number;
}) {
  // Layer 0 is the source alone, so open the first neighbours instead.
  const [selected, setSelected] = useState(layers.length > 1 ? 1 : 0);
  // A loop, not Math.max(...): a path graph can have a layer per node.
  const largest = useMemo(
    () => layers.reduce((max, l) => Math.max(max, l.layer.length), 1),
    [layers]
  );
  const cumulative = useMemo(() => {
    let total = 0;
    return layers.map((l) => (total += l.layer.length));
  }, [layers]);

  const layer = layers[selected];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row lg:gap-4">
      <div className="flex h-48 shrink-0 flex-col gap-2 lg:h-auto lg:w-96">
        <div className="flex items-baseline justify-between">
          <h3 className="font-semibold">Layers</h3>
          <span className="text-sm text-typography-secondary">
            hops from the source
          </span>
        </div>
        <VirtualizedListPanel
          rowComponent={LayerRowComponent}
          rowCount={layers.length}
          rowHeight={LAYER_ROW_HEIGHT}
          rowProps={{
            layers,
            selected,
            onSelect: setSelected,
            largest,
            cumulative,
            nodesFound,
          }}
        />
      </div>
      {layer && (
        <NodeChipPanel
          key={selected}
          title={layer.index === 0 ? "Source" : `Layer ${layer.index}`}
          subtitle={layerSubtitle(layer, nodesFound)}
          nodes={layer.layer}
        />
      )}
    </div>
  );
}

function layerSubtitle(layer: Layer, nodesFound: number): string {
  const count = layer.layer.length;
  const nodes = `${count.toLocaleString()} ${count === 1 ? "node" : "nodes"}`;
  if (layer.index === 0) return nodes;
  const hops = `${layer.index} ${layer.index === 1 ? "hop" : "hops"} away`;
  const share = percent(nodesFound > 0 ? count / nodesFound : 0);
  return `${nodes} · ${hops} · ${share} of reached`;
}

function LayerRowComponent({
  index,
  style,
  layers,
  selected,
  onSelect,
  largest,
  cumulative,
  nodesFound,
}: RowComponentProps<{
  layers: Layer[];
  selected: number;
  onSelect: (index: number) => void;
  largest: number;
  cumulative: number[];
  nodesFound: number;
}>) {
  const layer = layers[index];
  const count = layer.layer.length;
  const isSelected = index === selected;
  return (
    <div style={style} className="px-1 py-0.5">
      <button
        type="button"
        onClick={() => onSelect(index)}
        aria-pressed={isSelected}
        title={`${percent(cumulative[index] / Math.max(1, nodesFound))} of the reached nodes are within ${layer.index} hops`}
        className={cn(
          "grid h-full w-full cursor-pointer grid-cols-[3rem_minmax(0,1fr)_4.5rem] items-center gap-2 rounded-md px-2 text-left text-base",
          isSelected ? "bg-primary-low text-primary" : "hover:bg-neutral-low/60"
        )}
      >
        <span className="font-medium tabular-nums">{layer.index}</span>
        <span className="h-2.5 overflow-hidden rounded-full bg-neutral-low">
          <span
            className="block h-full rounded-full bg-primary/70"
            style={{ width: `${Math.max(2, (count / largest) * 100)}%` }}
          />
        </span>
        <span className="text-right tabular-nums">
          {count.toLocaleString()}
        </span>
      </button>
    </div>
  );
}
