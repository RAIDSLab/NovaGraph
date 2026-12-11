import { PartitionStats, PartitionView } from "../../components/partition-view";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import type { LeidenOutputData } from "~/igraph/algorithms/Community/IgraphLeiden";
import { createNumberInput } from "~/features/visualizer/inputs";

export const leiden = createGraphAlgorithm<LeidenOutputData>({
  id: "leiden",
  title: "Leiden Algorithm",
  description:
    "Improved Louvain algorithm that ensures more stable and well-connected communities.",
  ai: {
    questions: [
      "Communities with no disconnected pieces inside them",
      "A more reliable alternative to Louvain, with a resolution setting",
    ],
  },
  inputs: [
    createNumberInput({
      id: "leiden-resolution",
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
    return await igraphController.leidenCommunities(arg1);
  },
  output: (props) => <Leiden {...props} />,
  compare: {
    kind: "partition",
    family: "community",
    metric: "leiden",
    dataKey: "communities",
  },
});

function Leiden(props: GraphAlgorithmResult<LeidenOutputData>) {
  const { modularity, quality, communities } = props.data;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Leiden Algorithm completed successfully
        </p>
        <PartitionStats
          groups={communities}
          noun={{ one: "community", many: "communities" }}
          extra={[
            ["Modularity", modularity.toFixed(2)],
            ["Quality", quality.toFixed(2)],
          ]}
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
            Leiden detects communities by iteratively{" "}
            <span className="font-medium">optimizing modularity</span> while
            enforcing better connected, well-formed groups.
          </li>
          <li>
            <span className="font-medium">
              Modularity = {modularity.toFixed(2)}
            </span>{" "}
            is the standard modularity (resolution 1), comparable with Louvain
            and Fast Greedy.{" "}
            <span className="font-medium">Quality = {quality.toFixed(2)}</span>{" "}
            is modularity at the chosen resolution (the value Leiden optimizes);
            compare it only on the{" "}
            <span className="font-medium">same graph and resolution</span>.
          </li>
          <li>
            Resolution controls granularity:{" "}
            <span className="font-medium">higher</span> → more/smaller
            communities; <span className="font-medium">lower</span> →
            fewer/larger.
          </li>
          <li>
            Use when you need{" "}
            <span className="font-medium">
              higher-quality, more stable partitions
            </span>{" "}
            than classic Louvain on complex graphs.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
