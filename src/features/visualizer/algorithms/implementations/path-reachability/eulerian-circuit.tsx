import { useDynamicRowHeight } from "react-window";

import { StepTableRow } from "../../components/step-table";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import type { EulerianCircuitOutputData } from "~/igraph/algorithms/Misc/IgraphEulerianCircuit";
import { eulerianCircuitSliceSteps } from "~/features/visualizer/layer-slice";

export const eulerianCircuit = createGraphAlgorithm<EulerianCircuitOutputData>({
  id: "eulerian-circuit",
  title: "Eulerian Circuit",
  description:
    "Finds a path that visits every edge exactly once and returns to the starting node.",
  ai: {
    questions: [
      "A closed tour that traverses each edge once and ends where it began",
    ],
  },
  inputs: [],
  wasmFunction: async (igraphController, _) => {
    return await igraphController.eulerianCircuit();
  },
  output: (props) => <EulerianCircuit {...props} />,
  buildSliceSteps: eulerianCircuitSliceSteps,
});

function EulerianCircuit(
  props: GraphAlgorithmResult<EulerianCircuitOutputData>
) {
  const { path, hasCircuit, message } = props.data;
  const hasUsableCircuit = (hasCircuit ?? true) && path.length > 0;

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
      {hasUsableCircuit ? (
        <p className="font-medium text-sm text-positive">
          ✓ Eulerian Circuit completed successfully
        </p>
      ) : (
        <p className="font-medium text-sm text-warning">
          {message ?? "No Eulerian circuit exists for the current graph."}
        </p>
      )}

      {/* Statistics */}
      <p className="text-sm text-typography-secondary">
        Total Weight:{" "}
        <b className="text-typography-primary">
          {hasUsableCircuit ? cumulative[path.length - 1] : 0}
        </b>
      </p>

      {/* Step By Step */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 border-t border-t-border pt-3 isolate">
        <h3 className="shrink-0 font-semibold">Traversal Path</h3>
        <VirtualizedListPanel
          rowComponent={StepTableRow}
          rowCount={path.length + 1}
          rowHeight={rowHeight}
          rowProps={{ cumulative, path }}
        />
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            An Eulerian circuit is a closed walk that{" "}
            <span className="font-medium">uses every edge exactly once</span>{" "}
            and returns to the start.
          </li>
          <li>
            The list shows the exact edge sequence of that circuit and the{" "}
            <span className="font-medium">running total</span> of weights (or
            steps).
          </li>
          <li>
            Existence implies the graph meets Eulerian conditions (e.g., in
            undirected graphs,{" "}
            <span className="font-medium">all vertices have even degree</span>{" "}
            and the graph is connected on edges).
          </li>
          <li>
            Practical use: this is an{" "}
            <span className="font-medium">edge-covering tour</span>, useful in
            routing/inspection problems where every link must be traversed once.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
