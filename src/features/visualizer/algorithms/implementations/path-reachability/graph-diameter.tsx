import { useDynamicRowHeight } from "react-window";

import { StepTableRow } from "../../components/step-table";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import type { GraphDiameterOutputData } from "~/igraph/algorithms/Misc/IgraphDiameter";
import { graphDiameterSliceSteps } from "~/features/visualizer/layer-slice";

export const graphDiameter = createGraphAlgorithm<GraphDiameterOutputData>({
  id: "graph-diameter",
  title: "Graph Diameter",
  description: "Calculates the longest shortest path between any two nodes.",
  ai: {
    questions: [
      "How far apart are the two most distant nodes?",
      "Longest shortest path in the graph",
    ],
  },
  inputs: [],
  wasmFunction: async (igraphController, _) => {
    return await igraphController.graphDiameter();
  },
  output: (props) => <GraphDiameter {...props} />,
  buildSliceSteps: graphDiameterSliceSteps,
});

function GraphDiameter(props: GraphAlgorithmResult<GraphDiameterOutputData>) {
  const { source, target, diameter, path } = props.data;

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
          ✓ Graph Diameter completed successfully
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
            <span className="text-typography-secondary">
              Diameter/Total Weight:
            </span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {diameter ?? cumulative[path.length - 1]}
            </span>
          </div>
        </div>

        {/* Step By Step */}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 border-t border-t-border pt-3 isolate">
        <h3 className="shrink-0 font-semibold">Step By Step</h3>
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
            The graph diameter is the length of the{" "}
            <span className="font-medium">longest shortest path</span> between
            any two nodes.
          </li>
          <li>
            The pair shown (<span className="font-medium">{source}</span> →{" "}
            <span className="font-medium">{target}</span>) achieves this
            diameter, with the listed{" "}
            <span className="font-medium">shortest-path sequence</span>.
          </li>
          <li>
            The reported value (<span className="font-medium">{diameter}</span>{" "}
            or total cumulative weight) is the{" "}
            <span className="font-medium">distance</span> of that path.
          </li>
          <li>
            Interpretation: a larger diameter suggests{" "}
            <span className="font-medium">sparser or more elongated</span>{" "}
            connectivity; a smaller one indicates a more{" "}
            <span className="font-medium">compact</span> network.
          </li>
          <li>
            In weighted graphs, diameter reflects{" "}
            <span className="font-medium">cost/delay</span>; in unweighted
            graphs, it counts <span className="font-medium">hops</span>.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
