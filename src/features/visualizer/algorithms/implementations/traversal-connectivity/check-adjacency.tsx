import { ClickableNodeLabel } from "../../components/clickable-node-label";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";
import { WhatThisMeansSection } from "../../components/what-this-means-section";

import { cn } from "~/lib/utils";
import { createAlgorithmSelectInput } from "~/features/visualizer/inputs";
import type { VerticesAreAdjacentOutputData } from "~/igraph/algorithms/Misc/IgraphVerticesAreAdjacent";

export const checkAdjacency =
  createGraphAlgorithm<VerticesAreAdjacentOutputData>({
    id: "check-adjacency",
    title: "Check Adjacency",
    description: "Checks to see if two nodes are connected by a single edge.",
    ai: {
      questions: ["Is there an edge between two given nodes?"],
    },
    inputs: [
      createAlgorithmSelectInput({
        id: "check-adjacency-start-node",
        key: "start_node",
        displayName: "Start Node",
        source: "nodes",
        required: true,
      }),
      createAlgorithmSelectInput({
        id: "check-adjacency-end-node",
        key: "end_node",
        displayName: "End Node",
        source: "nodes",
        required: true,
      }),
    ],
    wasmFunction: async (igraphController, [arg1, arg2]) => {
      return await igraphController.verticesAreAdjacent(arg1, arg2);
    },
    output: (props) => <CheckAdjacency {...props} />,
  });

function CheckAdjacency(
  props: GraphAlgorithmResult<VerticesAreAdjacentOutputData>
) {
  const { source, target, adjacent, weight } = props.data;
  return (
    <div className="space-y-3">
      <p className="font-medium text-sm text-positive">
        ✓ Check Adjacency completed successfully
      </p>

      <div className="flex flex-wrap items-center gap-3 border-t border-t-border pt-3 text-sm">
        <ClickableNodeLabel label={source} variant="chip" />
        <span className="text-typography-tertiary">→</span>
        <ClickableNodeLabel label={target} variant="chip" />
        <span
          className={cn(
            "rounded-md px-2 py-0.5 font-medium",
            adjacent
              ? "bg-positive/10 text-positive"
              : "bg-critical/10 text-critical"
          )}
        >
          {adjacent ? "✓ Adjacent" : "✗ Not adjacent"}
        </span>
        {/* Weight only means something when the edge exists. */}
        {adjacent && (
          <span className="text-typography-secondary">
            Edge weight:{" "}
            <span className="font-medium text-typography-primary">
              {weight != null ? weight : "unweighted"}
            </span>
          </span>
        )}
      </div>

      <WhatThisMeansSection>
        <p className="text-typography-secondary text-sm">
          {adjacent
            ? `${source} has an edge to ${target}: one step connects them.`
            : `${source} has no edge to ${target}; reaching it takes more than one step, if it is reachable at all.`}
        </p>
      </WhatThisMeansSection>
    </div>
  );
}
