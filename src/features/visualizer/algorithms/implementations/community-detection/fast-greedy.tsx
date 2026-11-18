import { useDynamicRowHeight, type RowComponentProps } from "react-window";
import { ChevronRight } from "lucide-react";

import { ClickableNodeLabel } from "../../components/clickable-node-label";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import type { FastGreedyOutputData } from "~/igraph/algorithms/Community/IgraphFastGreedy";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";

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

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 40,
  });

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <p className="font-medium text-sm text-positive">
        ✓ Fast Greedy completed successfully
      </p>

      {/* Statistics */}
      <p className="text-sm text-typography-secondary">
        Modularity:{" "}
        <b className="text-typography-primary">{modularity.toFixed(2)}</b>
      </p>

      {/* Communities */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 pt-3 border-t border-t-border">
        <h3 className="shrink-0 font-semibold">Communities</h3>
        {communities.length > 0 ? (
          <VirtualizedListPanel
            rowComponent={FastGreedyCommunityRowComponent}
            rowCount={communities.length}
            rowHeight={rowHeight}
            rowProps={{ communities }}
          />
        ) : (
          <p className="text-critical font-medium">No communities found</p>
        )}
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

function FastGreedyCommunityRowComponent({
  index,
  style,
  communities,
}: RowComponentProps<{ communities: FastGreedyOutputData["communities"] }>) {
  const community = communities[index];
  return (
    <div key={index} style={style}>
      <Collapsible
        defaultOpen={true}
        className="border border-primary-low rounded-md mb-2 transition-colors duration-150 hover:bg-primary-low/50"
      >
        <CollapsibleTrigger className="px-3 py-1.5 w-full flex items-center justify-between">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold">Community {index + 1}</p>
            <span className="px-3 py-1.5 rounded-md text-xs bg-primary-low text-primary">
              {community.size} nodes
            </span>
          </div>
          <ChevronRight />
        </CollapsibleTrigger>
        <CollapsibleContent className="px-3 py-2 flex flex-wrap gap-1">
          {community.members.map((c, i) => (
            <ClickableNodeLabel
              key={`${index}-${i}-${c}`}
              label={c}
              variant="chip"
            />
          ))}
          {community.truncated ? (
            <span className="w-full text-xs text-typography-secondary">
              Showing {community.members.length} of {community.size} members
            </span>
          ) : null}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
