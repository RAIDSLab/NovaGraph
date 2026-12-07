import { PartitionStats, PartitionView } from "../../components/partition-view";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import type { LouvainOutputData } from "~/igraph/algorithms/Community/IgraphLouvain";
import { createNumberInput } from "~/features/visualizer/inputs";

export const louvain = createGraphAlgorithm<LouvainOutputData>({
  id: "louvain",
  title: "Louvain Algorithm",
  description:
    "Finds communities by maximizing modularity in a hierarchical way. Resolution determines the size of the communities, with higher values resulting in smaller communities.",
  ai: {
    questions: [
      "Which groups or clusters does the graph split into?",
      "Find tight-knit circles of nodes",
      "Bigger or smaller communities via resolution",
    ],
  },
  inputs: [
    createNumberInput({
      id: "louvain-resolution",
      key: "resolution",
      displayName: "Resolution",
      defaultValue: 1,
      min: 0.1,
      max: 2,
      step: 0.01,
      required: true,
    }),
  ],
  wasmFunction: async (igraphController, [arg1]) => {
    return await igraphController.louvainCommunities(arg1);
  },
  output: (props) => <Louvain {...props} />,
  compare: {
    kind: "partition",
    family: "community",
    metric: "louvain",
    dataKey: "communities",
  },
});

function Louvain(props: GraphAlgorithmResult<LouvainOutputData>) {
  const { modularity, communities } = props.data;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Louvain Algorithm completed successfully
        </p>
        <PartitionStats
          groups={communities}
          noun={{ one: "community", many: "communities" }}
          extra={[["Modularity", modularity.toFixed(2)]]}
        />
      </div>
      <div className="flex min-h-0 flex-1 flex-col border-t border-t-border pt-3">
        <PartitionView
          groups={communities}
          noun={{ one: "community", many: "communities" }}
        />
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            Louvain hierarchically{" "}
            <span className="font-medium">maximizes modularity</span> to find
            communities—merging nodes/communities that improve the score.
          </li>
          <li>
            The shown modularity (
            <span className="font-medium">{modularity.toFixed(2)}</span>) rates
            how well the partition separates dense internal links from sparse
            external ones.
          </li>
          <li>
            Resolution tunes community size:{" "}
            <span className="font-medium">higher</span> → smaller communities;{" "}
            <span className="font-medium">lower</span> → larger ones.
          </li>
          <li>
            Good default for{" "}
            <span className="font-medium">modularity-based clustering</span>;
            consider Leiden for improved connectivity/stability.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
