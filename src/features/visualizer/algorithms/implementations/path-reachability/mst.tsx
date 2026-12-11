import { useState } from "react";
import { useDynamicRowHeight, type RowComponentProps } from "react-window";

import { ClickableNodeLabel } from "../../components/clickable-node-label";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import InputComponent, {
  createEmptyInputResult,
  createSwitchInput,
} from "~/features/visualizer/inputs";
import type { MinimalSpanningTreeOutputData } from "~/igraph/algorithms/PathFinding/IgraphMST";
import { mstSliceSteps } from "~/features/visualizer/layer-slice";

export const mst = createGraphAlgorithm<MinimalSpanningTreeOutputData>({
  id: "mst",
  title: "Minimum Spanning Tree",
  description:
    "Finds the subset of edges that connects all nodes in the graph with the minimum possible total edge weight.",
  ai: {
    questions: [
      "Cheapest set of edges that keeps every node connected",
      "Backbone network with the least total edge weight",
    ],
  },
  inputs: [],
  wasmFunction: async (igraphController, _) => {
    return await igraphController.minimumSpanningTree();
  },
  output: (props) => <MinimalSpanningTree {...props} />,
  buildSliceSteps: mstSliceSteps,
});

function MinimalSpanningTree(
  props: GraphAlgorithmResult<MinimalSpanningTreeOutputData>
) {
  const { weighted, maxEdges, totalWeight, edges } = props.data;

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 48,
  });

  const showWeightsInput = createSwitchInput({
    id: "mst-show-weights",
    key: "show_weights",
    displayName: "Show Weights",
    defaultValue: weighted ?? false,
    disabled: !weighted,
    showLabel: false,
  });

  const [showWeight, setShowWeight] = useState(
    createEmptyInputResult(showWeightsInput)
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Minimum Spanning Tree completed successfully
        </p>

        {/* Statistics */}
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">
              Number of Edges Selected:
            </span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {edges.length}
            </span>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">
              Maximum Number of Edges:
            </span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {maxEdges}
            </span>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Total Weight:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {/* Unweighted: each selected edge costs 1, so total = edge count. */}
              {totalWeight ?? edges.length}
            </span>
          </div>
        </div>

        {/* Edges */}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 border-t border-t-border pt-3 isolate">
        <div className="flex items-center justify-between">
          <h3 className="shrink-0 font-semibold">
            Minimum Spanning Tree Edges
          </h3>
          <div className="flex gap-2">
            <span className="text-sm">Show Weight:</span>
            <InputComponent
              input={showWeightsInput}
              value={showWeight.value}
              onChange={setShowWeight}
            />
          </div>
        </div>
        <VirtualizedListPanel
          rowComponent={MSTEdgeRowComponent}
          rowCount={edges.length + 1} // Top header row
          rowHeight={rowHeight}
          rowProps={{ showWeight: showWeight.value ?? false, edges }}
        />
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            The Minimum Spanning Tree connects{" "}
            <span className="font-medium">all reachable nodes</span> with
            <span className="font-medium"> no cycles</span> and the{" "}
            <span className="font-medium">smallest possible total weight</span>{" "}
            (for weighted graphs).
          </li>
          <li>
            MST is defined for <span className="font-medium">undirected</span>{" "}
            graphs.
          </li>
          <li>
            The list shows the exact set of edges chosen. With weights shown,
            the
            <span className="font-medium"> Total Weight</span> is the sum over
            these edges; when hidden/unweighted, each edge counts as cost{" "}
            <span className="font-medium">1</span>.
          </li>
          <li>
            In a connected undirected graph with <i>V</i> nodes, an MST has{" "}
            <span className="font-medium">V − 1 edges</span>. If fewer edges
            appear, the graph is{" "}
            <span className="font-medium">disconnected</span>.
          </li>
          <li>
            There can be{" "}
            <span className="font-medium">multiple valid MSTs</span> if
            different edge sets have the same total weight.
          </li>
          <li>
            MSTs are useful for{" "}
            <span className="font-medium">backbone design</span> (networks,
            roads, wiring) and for removing redundancy while keeping the graph
            connected.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}

function MSTEdgeRowComponent({
  index,
  style,
  showWeight,
  edges,
}: RowComponentProps<{
  showWeight: boolean;
  edges: MinimalSpanningTreeOutputData["edges"];
}>) {
  const columns = showWeight
    ? "3.5rem minmax(0, 1fr) minmax(0, 1fr) 6rem"
    : "3.5rem minmax(0, 1fr) minmax(0, 1fr)";
  const rowStyle = { ...style, gridTemplateColumns: columns };

  if (index === 0) {
    return (
      <div
        className="grid bg-tabdock text-sm font-medium text-typography-secondary"
        style={rowStyle}
      >
        <span className="px-3 py-1.5 text-right">No.</span>
        <span className="px-3 py-1.5">From</span>
        <span className="px-3 py-1.5">To</span>
        {showWeight && <span className="px-3 py-1.5 text-right">Weight</span>}
      </div>
    );
  }

  const edge = edges[index - 1];
  return (
    <div className="grid text-base not-odd:bg-neutral-low/50" style={rowStyle}>
      <span className="px-3 py-1.5 text-right tabular-nums text-typography-secondary">
        {edge.num}
      </span>
      <ClickableNodeLabel label={edge.from} className="px-3 py-1.5 truncate" />
      <ClickableNodeLabel label={edge.to} className="px-3 py-1.5 truncate" />
      {showWeight && (
        <span className="px-3 py-1.5 text-right tabular-nums">
          {edge.weight?.toFixed(2)}
        </span>
      )}
    </div>
  );
}
