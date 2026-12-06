import { useDynamicRowHeight } from "react-window";

import { StepTableRow } from "../../components/step-table";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import { createAlgorithmSelectInput } from "~/features/visualizer/inputs";
import { dijkstraAToBSliceSteps } from "~/features/visualizer/layer-slice";
import type { DijkstraAToBOutputData } from "~/igraph/algorithms/PathFinding/IgraphDijkstraAtoB";

export const dijkstraAToB = createGraphAlgorithm<DijkstraAToBOutputData>({
  id: "dijkstra-a-b",
  title: "Dijkstra (A to B)",
  description: "Finds the shortest path from one node to another",
  ai: {
    questions: [
      "How do I get from one named node to another?",
      "Best route between two nodes",
    ],
  },
  inputs: [
    createAlgorithmSelectInput({
      id: "dijkstra-a-to-b-start-node",
      key: "start_node",
      displayName: "Start Node",
      source: "nodes",
      required: true,
    }),
    createAlgorithmSelectInput({
      id: "dijkstra-a-to-b-end-node",
      key: "end_node",
      displayName: "End Node",
      source: "nodes",
      required: true,
    }),
  ],
  wasmFunction: async (igraphController, [arg1, arg2]) => {
    return await igraphController.dijkstraAToB(arg1, arg2);
  },
  output: (props) => <DijkstraAToB {...props} />,
  buildSliceSteps: dijkstraAToBSliceSteps,
});

function DijkstraAToB(props: GraphAlgorithmResult<DijkstraAToBOutputData>) {
  const { source, target, path, totalWeight } = props.data;
  // Older WASM builds lack `reachable`; source === target is a zero-step path.
  const reachable =
    props.data.reachable ?? (path.length > 0 || source === target);
  const sameNode = reachable && path.length === 0;

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 44,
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
          ✓ Dijkstra A to B completed successfully
        </p>

        {/* Statistics */}
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Source:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {source}
            </span>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Target:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {target}
            </span>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Total Weight:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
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
            rowComponent={StepTableRow}
            rowCount={path.length + 1}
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
            Dijkstra computes the{" "}
            <span className="font-medium">minimum-weight path</span> from{" "}
            <span className="font-medium">{source}</span> to{" "}
            <span className="font-medium">{target}</span> assuming{" "}
            <span className="font-medium">no negative edges</span>. With
            negative edges, use Bellman-Ford.
          </li>
          <li>
            The “Step by Step” list shows each traversed edge and the{" "}
            <span className="font-medium">cumulative cost</span> after that
            step.
          </li>
          <li>
            <span className="font-medium">Total Weight</span> is the minimal
            cost for reaching the target via the shown path.
          </li>
          <li>
            Minimal weight ≠ minimal hops. Dijkstra optimizes sum of weights.
          </li>
          <li>
            If no path is shown, the target is{" "}
            <span className="font-medium">unreachable</span> from the source.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
