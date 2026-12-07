import { PartitionStats, PartitionView } from "../../components/partition-view";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import type { LabelPropagationOutputData } from "~/igraph/algorithms/Community/IgraphLabelPropagation";

export const labelPropagation =
  createGraphAlgorithm<LabelPropagationOutputData>({
    id: "label-propagation",
    title: "Label Propagation",
    description:
      "Assigns nodes to communities based on their labels. Results may vary between runs due to the randomness of the algorithm.",
    ai: {
      questions: ["Rough communities quickly on a large graph"],
    },
    inputs: [],
    wasmFunction: async (igraphController, _) => {
      return await igraphController.labelPropagation();
    },
    output: (props) => <LabelPropagation {...props} />,
    compare: {
      kind: "partition",
      family: "community",
      metric: "label-propagation",
      dataKey: "communities",
    },
  });

function LabelPropagation(
  props: GraphAlgorithmResult<LabelPropagationOutputData>
) {
  const { communities } = props.data;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Label Propagation completed successfully
        </p>
        <PartitionStats
          groups={communities}
          noun={{ one: "community", many: "communities" }}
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
            Label Propagation assigns communities by letting nodes adopt the{" "}
            <span className="font-medium">
              most common label among neighbors
            </span>{" "}
            until labels stabilize.
          </li>
          <li>
            The listed communities are the final labels; results can{" "}
            <span className="font-medium">vary between runs</span> due to random
            tie-breaking.
          </li>
          <li>
            Fast and scalable: good for large graphs when you need a{" "}
            <span className="font-medium">quick partition</span> without
            optimizing a global objective like modularity.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
