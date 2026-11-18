import { type RowComponentProps } from "react-window";
import { ClickableNodeLabel } from "../../components/clickable-node-label";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";

import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import { topologicalSortSliceSteps } from "~/features/visualizer/layer-slice";
import type { TopologicalSortOutputData } from "~/igraph/algorithms/Misc/IgraphTopologicalSort";

export const topologicalSort = createGraphAlgorithm<TopologicalSortOutputData>({
  id: "topological-sort",
  title: "Topological Sort",
  description:
    "Orders nodes in a directed acyclic graph (DAG) such that all edges go from earlier to later nodes",
  ai: {
    questions: [
      "Order the nodes so that every edge points from earlier to later",
      "Dependency or prerequisite order of the nodes",
    ],
    requires: { directed: true },
  },
  inputs: [],
  wasmFunction: async (igraphController, _) => {
    return await igraphController.topologicalSort();
  },
  output: (props) => <TopologicalSort {...props} />,
  buildSliceSteps: topologicalSortSliceSteps,
});

function TopologicalSort(
  props: GraphAlgorithmResult<TopologicalSortOutputData>
) {
  const { order } = props.data;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <p className="font-medium text-sm text-positive">
        ✓ Topological Sort completed successfully
      </p>

      {/* Statistics */}
      <p className="text-sm text-typography-secondary">
        Valid Execution Order Found:{" "}
        <b className="text-typography-primary">{order.length}</b> can be
        processed in dependency order
      </p>

      {/* Topological Order */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 pt-3 border-t border-t-border">
        <h3 className="shrink-0 font-semibold">Topological Order</h3>
        <VirtualizedListPanel
            rowComponent={TopologicalOrderRowComponent}
            rowCount={order.length + 1} // Top header row
            rowHeight={36}
            rowProps={{ order }}
          />
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            Topological sort orders a{" "}
            <span className="font-medium">directed acyclic graph (DAG)</span> so
            every edge goes from an earlier node to a later node.
          </li>
          <li>
            It’s useful for{" "}
            <span className="font-medium">dependency planning</span> (e.g.,
            tasks before tasks),
            <span className="font-medium"> build/compile pipelines</span>, and
            reasoning about causality in DAGs.
          </li>
          <li>
            Earlier nodes can be considered{" "}
            <span className="font-medium">prerequisites</span> for nodes that
            appear after them; later nodes depend (directly or indirectly) on
            earlier ones.
          </li>
          <li>
            We produced an order of{" "}
            <span className="font-medium">{order.length}</span> nodes.
            Processing nodes in this sequence respects all prerequisites.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}

function TopologicalOrderRowComponent({
  index,
  style,
  order: orders,
}: RowComponentProps<{ order: TopologicalSortOutputData["order"] }>) {
  // Top header row
  if (index === 0) {
    return (
      <div key={index} className="grid grid-cols-2 bg-tabdock" style={style}>
        <span className="font-semibold text-sm px-3 py-1.5">Order</span>
        <span className="font-semibold text-sm px-3 py-1.5">Node</span>
      </div>
    );
  }

  const order = orders[index - 1];
  return (
    <div
      key={index}
      className="grid grid-cols-2 not-odd:bg-neutral-low/50"
      style={style}
    >
      <span className="px-3 py-1.5">{index}</span>
      <ClickableNodeLabel label={order} className="px-3 py-1.5 truncate" />
    </div>
  );
}
