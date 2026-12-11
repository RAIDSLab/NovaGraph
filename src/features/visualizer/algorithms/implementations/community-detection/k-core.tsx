import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";
import { NodeChipPanel } from "../../components/node-chip-panel";
import { percent } from "../../components/percent";
import { useStore } from "../../../hooks/use-store";
import { WhatThisMeansSection } from "../../components/what-this-means-section";

import { createNumberInput } from "~/features/visualizer/inputs";
import type { KCoreOutputData } from "~/igraph/algorithms/Community/IgraphKCore";

export const kCore = createGraphAlgorithm<KCoreOutputData>({
  id: "k-core",
  title: "K-Core Decomposition",
  description:
    "Finds groups of nodes where each has at least k neighbors within the group.",
  ai: {
    questions: [
      "Which nodes remain once every node with fewer than k neighbours is removed?",
      "Find the most cohesive inner group of the network",
    ],
  },
  inputs: [
    createNumberInput({
      id: "k-core-k",
      key: "k",
      displayName: "K",
      defaultValue: 1,
      min: 1,
      step: 1,
      required: true,
    }),
  ],
  wasmFunction: async (igraphController, [arg1]) => {
    return await igraphController.kCore(arg1);
  },
  output: (props) => <KCore {...props} />,
});

function KCore(props: GraphAlgorithmResult<KCoreOutputData>) {
  const { k, max_coreness, cores } = props.data;
  const { database } = useStore();
  const graphSize = database.graph.nodes.length;
  const share = percent(graphSize > 0 ? cores.length / graphSize : 0);

  const stats: [string, string][] = [
    ["k", String(k)],
    ["Max coreness", String(max_coreness)],
    ["Nodes in core", `${cores.length.toLocaleString()} (${share} of nodes)`],
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ K-Core Decomposition completed successfully
        </p>
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          {stats.map(([name, value]) => (
            <div key={name} className="flex min-w-0 items-baseline gap-1.5">
              <span className="text-typography-secondary">{name}:</span>
              <span className="min-w-0 font-medium text-typography-primary break-words">
                {value}
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col border-t border-t-border pt-3">
        {cores.length > 0 ? (
          <NodeChipPanel
            title={`Nodes in the ${k}-core`}
            subtitle={`${cores.length.toLocaleString()} ${cores.length === 1 ? "node" : "nodes"} · ${share} of the graph`}
            nodes={cores}
          />
        ) : (
          <p className="text-sm text-typography-secondary">
            No {k}-core: no group of nodes has at least {k} neighbours each
            inside the group. The largest k with a non-empty core is{" "}
            <span className="font-medium">{max_coreness}</span>.
          </p>
        )}
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            A <span className="font-medium">{k}-core</span> is the maximal set
            of nodes where every node has degree{" "}
            <span className="font-medium">≥ {k}</span>{" "}
            <em>within the induced subgraph</em>.
          </li>
          <li>
            The {cores.length} nodes listed form the{" "}
            <span className="font-medium">{k}-core</span>; removing any node
            would violate the degree threshold for someone in the set.
          </li>
          <li>
            <span className="font-medium">Max coreness = {max_coreness}</span>{" "}
            means the graph contains a non-empty{" "}
            <span className="font-medium">{max_coreness}-core</span>; higher
            coreness suggests a denser, more central nucleus.
          </li>
          <li>
            Use cases: peeling dense layers, identifying robust “core” regions,
            and seeding community/centrality analyses.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
