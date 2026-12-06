import { PartitionStats, PartitionView } from "../../components/partition-view";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import { wccSliceSteps } from "~/features/visualizer/layer-slice";
import type { WCCOutputData } from "~/igraph/algorithms/Community/IgraphWeaklyConnectedComponents";

export const wcc = createGraphAlgorithm<WCCOutputData>({
  id: "wcc",
  title: "Weakly Connected (WCC)",
  description: "Finds the weakly connected components in a graph.",
  ai: {
    questions: [
      "Is the graph connected, or split into separate islands?",
      "Find the separate parts of the graph",
    ],
  },
  inputs: [],
  wasmFunction: async (igraphController, _) => {
    return await igraphController.weaklyConnectedComponents();
  },
  output: (props) => <WCC {...props} />,
  buildSliceSteps: wccSliceSteps,
  compare: {
    kind: "partition",
    family: "connectivity",
    metric: "wcc",
    dataKey: "components",
  },
});

function WCC(props: GraphAlgorithmResult<WCCOutputData>) {
  const { components } = props.data;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Weakly Connected Components (WCC) completed successfully
        </p>
        <PartitionStats
          groups={components}
          noun={{ one: "component", many: "components" }}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col border-t border-t-border pt-3">
        <PartitionView
          groups={components}
          noun={{ one: "component", many: "components" }}
        />
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            Weakly Connected Components (WCCs) partition an{" "}
            <span className="font-medium">undirected</span> graph into groups
            that are connected.
          </li>
          <li>
            This is useful for understanding{" "}
            <span className="font-medium">coarse connectivity</span>,
            discovering islands of nodes that belong together.
          </li>
          <li>
            We found <span className="font-medium">{components.length}</span>{" "}
            component{components.length !== 1 ? "s" : ""}. Each listed
            “Component” contains nodes that are mutually reachable.
          </li>
          <li>
            Nodes in the <span className="font-medium">same component</span>{" "}
            share at least one undirected path between them; nodes in{" "}
            <span className="font-medium">different components</span> do not.
          </li>
          <li>
            Relationship to SCC:{" "}
            <span className="font-medium">SCCs are finer</span> than WCCs. Each
            SCC lies entirely inside a single WCC; a WCC may contain multiple
            SCCs.
          </li>
          <li>
            In an <span className="font-medium">undirected</span> graph, WCCs
            are exactly the usual connected components.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
