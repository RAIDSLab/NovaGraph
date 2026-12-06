import { PartitionStats, PartitionView } from "../../components/partition-view";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import type { FastGreedyOutputData } from "~/igraph/algorithms/Community/IgraphFastGreedy";

export const fastGreedy = createGraphAlgorithm<FastGreedyOutputData>({
  id: "fast-greedy",
  title: "Fast Greedy Algorithm",
  description: "Builds communities by greedily optimizing modularity.",
  ai: {
    questions: [
      "Detect communities by greedily merging groups to raise modularity",
    ],
  },
  inputs: [],
  wasmFunction: async (igraphController, _) => {
    return await igraphController.fastGreedyCommunities();
  },
  output: (props) => <FastGreedy {...props} />,
  compare: {
    kind: "partition",
    family: "community",
    metric: "fast-greedy",
    dataKey: "communities",
  },
});

function FastGreedy(props: GraphAlgorithmResult<FastGreedyOutputData>) {
  const { modularity, communities } = props.data;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Fast Greedy completed successfully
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
            Fast Greedy groups nodes into communities by{" "}
            <span className="font-medium">greedily maximizing modularity</span>,
            a score that rewards dense links inside communities and sparse links
            between them.
          </li>
          <li>
            The reported modularity (
            <span className="font-medium">{modularity.toFixed(2)}</span>)
            summarizes the partition’s quality;{" "}
            <span className="font-medium">higher is better</span> for the same
            graph/weighting.
          </li>
          <li>
            Each “Community” lists its member nodes. Communities may vary in
            size; very small ones can indicate outliers or bridge regions.
          </li>
          <li>
            Use cases: quick community detection on large graphs; baseline to
            compare with Louvain/Leiden results.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
