import { useDynamicRowHeight, type RowComponentProps } from "react-window";
import { ChevronRight } from "lucide-react";

import { ClickableNodeLabel } from "../../components/clickable-node-label";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import { wccSliceSteps } from "~/features/visualizer/layer-slice";
import type { WCCOutputData } from "~/igraph/algorithms/Community/IgraphWeaklyConnectedComponents";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";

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

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 40,
  });

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <p className="font-medium text-sm text-positive">
        ✓ Weakly Connected Components (WCC) completed successfully
      </p>

      {/* Components */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 pt-3 border-t border-t-border">
        <h3 className="shrink-0 font-semibold">Components</h3>
        <VirtualizedListPanel
          rowComponent={WCCRowComponent}
          rowCount={components.length}
          rowHeight={rowHeight}
          rowProps={{ components }}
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

function WCCRowComponent({
  index,
  style,
  components,
}: RowComponentProps<{ components: WCCOutputData["components"] }>) {
  const component = components[index];
  return (
    <div key={index} style={style}>
      <Collapsible
        defaultOpen={true}
        className="border border-primary-low rounded-md mb-2 transition-colors duration-150 hover:bg-primary-low/50"
      >
        <CollapsibleTrigger className="px-3 py-1.5 w-full flex items-center justify-between">
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold">Component {index + 1}</p>
            <span className="px-3 py-1.5 rounded-md text-xs bg-primary-low text-primary">
              {component.size} nodes
            </span>
          </div>
          <ChevronRight />
        </CollapsibleTrigger>
        <CollapsibleContent className="px-3 py-2 flex flex-wrap gap-1">
          {component.members.map((c, i) => (
            <ClickableNodeLabel
              key={`${index}-${i}-${c}`}
              label={c}
              variant="chip"
            />
          ))}
          {component.truncated ? (
            <span className="w-full text-xs text-typography-secondary">
              Showing {component.members.length} of {component.size} members
            </span>
          ) : null}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
