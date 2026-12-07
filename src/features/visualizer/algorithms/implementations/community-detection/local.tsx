import { useMemo } from "react";

import { NodeScoreResultsPanel } from "../../components/node-score-results-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import type { LocalClusteringCoefficientOutputData } from "~/igraph/algorithms/Community/IgraphLocalClusteringCoefficient";

export const localClusteringCoefficient =
  createGraphAlgorithm<LocalClusteringCoefficientOutputData>({
    id: "local-clustering-coefficient",
    title: "Local Clustering Coefficient",
    description:
      "Measures, for each node, the share of pairs of its neighbours that are connected to each other (0 to 1). A node with a coefficient of 0 is not part of any triangle. It does not measure how well connected the neighbours are to the rest of the graph; Eigenvector Centrality does.",
    ai: {
      questions: [
        "Do each node's neighbours know one another?",
        "How cliquish is each node's neighbourhood?",
      ],
    },
    inputs: [],
    wasmFunction: async (igraphController, _) => {
      return await igraphController.localClusteringCoefficient();
    },
    output: (props) => <LocalClusteringCoefficient {...props} />,
    compare: {
      kind: "node-score",
      family: "clustering",
      metric: "local-clustering",
      dataKey: "coefficients",
    },
  });

function LocalClusteringCoefficient(
  props: GraphAlgorithmResult<LocalClusteringCoefficientOutputData>
) {
  const { global_coefficient, average_coefficient, coefficients } = props.data;

  const items = useMemo(
    () => coefficients.map((c) => ({ node: c.node, score: c.value })),
    [coefficients]
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Local Clustering Coefficient completed successfully
        </p>

        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">
              Global Coefficient (Transitivity):
            </span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {global_coefficient.toFixed(4)}
            </span>
          </div>
          {average_coefficient != null && (
            <div className="flex min-w-0 items-baseline gap-1.5">
              <span className="text-typography-secondary">
                Average Local Coefficient:
              </span>
              <span className="min-w-0 font-medium text-typography-primary break-words">
                {average_coefficient.toFixed(4)}
              </span>
            </div>
          )}
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Nodes Analyzed:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {props.data.totalCount ?? items.length}
            </span>
          </div>
        </div>
      </div>

      <NodeScoreResultsPanel
        items={items}
        title="Coefficients"
        scoreHeader="Coefficient"
        showRank={false}
        totalCount={props.data.totalCount}
      />

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            A node's local clustering coefficient measures how many{" "}
            <span className="font-medium">triangles</span> it participates in
            relative to how many could exist among its neighbors (range 0-1).
          </li>
          <li>
            The table lists each node's coefficient;{" "}
            <span className="font-medium">higher values</span> mean the node
            sits in a tightly knit neighborhood.
          </li>
          <li>
            <span className="font-medium">
              Global coefficient = {global_coefficient.toFixed(4)}
            </span>{" "}
            is the graph's transitivity: 3 × triangles ÷ connected triples.
            {average_coefficient != null && (
              <>
                {" "}
                The{" "}
                <span className="font-medium">average local coefficient</span> (
                {average_coefficient.toFixed(4)}) averages the per-node values,
                counting nodes with fewer than two neighbors as 0.
              </>
            )}
          </li>
          <li>
            Use cases: spotting{" "}
            <span className="font-medium">cluster hubs</span>, measuring local
            cohesion, and comparing triangle-rich vs sparse regions.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
