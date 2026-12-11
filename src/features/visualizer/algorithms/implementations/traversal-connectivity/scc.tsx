import { PartitionStats, PartitionView } from "../../components/partition-view";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import { sccSliceSteps } from "~/features/visualizer/layer-slice";
import type { SCCOutputData } from "~/igraph/algorithms/Community/IgraphStronglyConnectedComponents";

export const scc = createGraphAlgorithm<SCCOutputData>({
  id: "scc",
  title: "Strongly Connected (SCC)",
  description: "Finds the strongly connected components in a graph.",
  ai: {
    questions: [
      "Groups whose members can all reach one another along edge directions",
      "Is the directed graph strongly connected?",
    ],
    requires: { directed: true },
  },
  inputs: [],
  wasmFunction: async (igraphController, _) => {
    return await igraphController.stronglyConnectedComponents();
  },
  output: (props) => <SCC {...props} />,
  buildSliceSteps: sccSliceSteps,
  compare: {
    kind: "partition",
    family: "connectivity",
    metric: "scc",
    dataKey: "components",
  },
});

function SCC(props: GraphAlgorithmResult<SCCOutputData>) {
  const { components } = props.data;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Strongly Connected Components (SCC) completed successfully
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
            Strongly Connected Components (SCCs) partition a{" "}
            <span className="font-medium">directed</span> graph into groups
            where every node can reach every other node by following edge
            directions.
          </li>
          <li>
            This is useful for understanding{" "}
            <span className="font-medium">
              cyclic structure, mutual reachability, and module/grouping
            </span>{" "}
            in directed networks (e.g., dependency cycles, bidirectional link
            clusters).
          </li>
          <li>
            We found <span className="font-medium">{components.length}</span>{" "}
            component{components.length !== 1 ? "s" : ""}. Each listed
            “Component” shows all nodes that are mutually reachable.
          </li>
          <li>
            Nodes in the <span className="font-medium">same component</span> can
            reach each other (both directions). Nodes in{" "}
            <span className="font-medium">different components</span> do not
            have mutual reachability.
          </li>
          <li>
            Collapsing each SCC into a single super-node yields a{" "}
            <span className="font-medium">DAG (acyclic)</span>, which can be
            analyzed or topologically ordered.
          </li>
          <li>
            In an <span className="font-medium">undirected</span> graph, SCCs
            coincide with connected components; single-node SCCs indicate nodes
            with no cycle-reachable peers.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
