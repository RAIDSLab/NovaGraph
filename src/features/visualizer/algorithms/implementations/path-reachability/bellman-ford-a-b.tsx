import { useDynamicRowHeight, type RowComponentProps } from "react-window";
import { ClickableNodeLabel } from "../../components/clickable-node-label";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";

import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import { createAlgorithmSelectInput } from "~/features/visualizer/inputs";
import { bellmanFordAToBSliceSteps } from "~/features/visualizer/layer-slice";
import type { BellmanFordAToBOutputData } from "~/igraph/algorithms/PathFinding/IgraphBellmanFordAtoB";

export const bellmanFordAToB = createGraphAlgorithm<BellmanFordAToBOutputData>({
  id: "bellman-ford-a-b",
  title: "Bellman-Ford (A to B)",
  description:
    "Finds the shortest path from one node to another, even with negative weights",
  ai: {
    questions: [
      "Cheapest path between two nodes when some weights are negative",
    ],
    requires: { weighted: true },
  },
  inputs: [
    createAlgorithmSelectInput({
      id: "bellman-ford-a-to-b-start-node",
      key: "start_node",
      displayName: "Start Node",
      source: "nodes",
      required: true,
    }),
    createAlgorithmSelectInput({
      id: "bellman-ford-a-to-b-end-node",
      key: "end_node",
      displayName: "End Node",
      source: "nodes",
      required: true,
    }),
  ],
  wasmFunction: async (igraphController, [arg1, arg2]) => {
    return await igraphController.bellmanFordAToB(arg1, arg2);
  },
  output: (props) => <BellmanFordAToB {...props} />,
  buildSliceSteps: bellmanFordAToBSliceSteps,
});

function BellmanFordAToB(
  props: GraphAlgorithmResult<BellmanFordAToBOutputData>
) {
  const { source, target, path, totalWeight } = props.data;
  // Older WASM builds lack `reachable`; source === target is a zero-step path.
  const reachable = props.data.reachable ?? (path.length > 0 || source === target);
  const sameNode = reachable && path.length === 0;

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 48,
  });

  const cumulative = path.reduce<number[]>((acc, step, i) => {
    const prev = acc[i - 1] ?? 0;
    acc.push(prev + (step.weight ?? 1));
    return acc;
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
        ✓ Bellman Ford A to B completed successfully
      </p>

      {/* Statistics */}
      <div className="flex flex-col gap-1.5 text-sm">
        <div className="flex items-start justify-between gap-4">
          <span className="text-typography-secondary">Source:</span>
          <span className="min-w-0 text-right font-medium text-typography-primary break-words">{source}</span>
        </div>
        <div className="flex items-start justify-between gap-4">
          <span className="text-typography-secondary">Target:</span>
          <span className="min-w-0 text-right font-medium text-typography-primary break-words">{target}</span>
        </div>
        <div className="flex items-start justify-between gap-4">
          <span className="text-typography-secondary">Total Weight:</span>
          <span className="min-w-0 text-right font-medium text-typography-primary break-words">
            {reachable
              ? (totalWeight ?? cumulative[path.length - 1] ?? 0)
              : "∞ (not reachable)"}
          </span>
        </div>
      </div>

      {/* Step By Step */}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 border-t border-t-border pt-3 isolate">
        <h3 className="shrink-0 font-semibold">Step By Step</h3>
        {path.length > 0 ? (
          <VirtualizedListPanel
            rowComponent={BFSinglePathRowComponent}
            rowCount={path.length}
            rowHeight={rowHeight}
            rowProps={{ cumulative, path }}
          />
        ) : sameNode ? (
          <p className="text-sm text-typography-secondary">
            Source and target are the same node, so no edges are needed
            (distance 0).
          </p>
        ) : (
          <p className="text-critical font-medium">Not reachable</p>
        )}
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            Bellman-Ford finds the{" "}
            <span className="font-medium">minimum-weight path</span> from{" "}
            <span className="font-medium">{source}</span> to{" "}
            <span className="font-medium">{target}</span>, supporting{" "}
            <span className="font-medium">negative edge weights</span>.
          </li>
          <li>
            The “Step by Step” list shows the exact edge sequence and the{" "}
            <span className="font-medium">running total</span> of path cost.
          </li>
          <li>
            The reported <span className="font-medium">Total Weight</span> is
            the final minimum cost for reaching the target.
          </li>
          <li>
            Shortest means{" "}
            <span className="font-medium">lowest total weight</span>, not fewest
            hops.
          </li>
          <li>
            If a <span className="font-medium">negative-weight cycle</span> is
            on any route to the target, a true shortest path doesn’t exist.
            (This result assumes none were detected for the nodes shown)
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}

function BFSinglePathRowComponent({
  index,
  style,
  cumulative,
  path: paths,
}: RowComponentProps<{
  cumulative: number[];
  path: BellmanFordAToBOutputData["path"];
}>) {
  const path = paths[index];
  return (
    <div key={index} style={style}>
      <div className="border border-border rounded-md px-4 py-3 space-y-1 mb-2">
        <div className="grid grid-cols-[36px_1fr_auto] gap-4">
          {/* Step number */}
          <p className="text-sm font-semibold">{index + 1}</p>

          {/* Source to Target */}
          <div className="min-w-0 overflow-hidden">
            <div className="flex items-center gap-2 h-full">
              <ClickableNodeLabel
                label={path.from}
                variant="chip"
                className="max-w-1/2 text-sm truncate whitespace-nowrap"
              />
              <span className="shrink-0">→</span>
              <ClickableNodeLabel
                label={path.to}
                variant="chip"
                className="max-w-1/2 text-sm truncate whitespace-nowrap"
              />
            </div>
          </div>

          {/* Weight */}
          <div className="text-right">
            <p className="font-semibold">+{path.weight ?? 1}</p>
            <p className="text-xs text-typography-secondary">Step weight</p>
          </div>
        </div>

        {/* Cumulative */}
        <p className="text-xs text-typography-secondary">
          Cumulative: {cumulative[index - 1] ?? 0} + {path.weight ?? 1} ={" "}
          <b>{cumulative[index]}</b>
        </p>
      </div>
    </div>
  );
}
