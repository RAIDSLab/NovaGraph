import { useDynamicRowHeight, type RowComponentProps } from "react-window";
import { ClickableNodeLabel } from "../../components/clickable-node-label";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { ChevronRight } from "lucide-react";

import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import type { TriangleCountOutputData } from "~/igraph/algorithms/Community/IgraphTriangles";

export const triangleCount = createGraphAlgorithm<TriangleCountOutputData>({
  id: "triangle-count",
  title: "Triangle Count",
  description:
    "Counts the number of triangles (groups of 3 connected nodes) in a graph.",
  ai: {
    questions: [
      "Count the closed triads in the graph",
      "Which nodes sit in many triangles?",
    ],
  },
  inputs: [],
  wasmFunction: async (igraphController, _) => {
    return await igraphController.triangles();
  },
  output: (props) => <TriangleCount {...props} />,
});

function TriangleCount(props: GraphAlgorithmResult<TriangleCountOutputData>) {
  const { triangles } = props.data;

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 40,
  });

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <p className="font-medium text-sm text-positive">
        ✓ Triangle Count completed successfully
      </p>

      {/* Statistics */}
      <p className="text-sm text-typography-secondary">
        Triangles Found:{" "}
        <b className="text-typography-primary">{triangles.length}</b>
      </p>

      {/* Triangles */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 pt-3 border-t border-t-border">
        <h3 className="shrink-0 font-semibold">Triangles</h3>
        {triangles.length > 0 ? (
          <VirtualizedListPanel
            rowComponent={TriangleCountRowComponent}
            rowCount={triangles.length}
            rowHeight={rowHeight}
            rowProps={{ triangles }}
          />
        ) : (
          <p className="text-critical font-medium">No triangles found</p>
        )}
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            Each entry is a{" "}
            <span className="font-medium">triangle (3-cycle)</span>, a trio of
            nodes where every pair is connected.
          </li>
          <li>
            The count (<span className="font-medium">{triangles.length}</span>)
            reflects how many such triangles exist; more triangles imply{" "}
            <span className="font-medium">higher transitivity</span> and local
            cohesion.
          </li>
          <li>
            Overlapping triangles often indicate{" "}
            <span className="font-medium">community cores</span> or tightly
            bonded subgraphs.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}

function TriangleCountRowComponent({
  index,
  style,
  triangles,
}: RowComponentProps<{
  triangles: TriangleCountOutputData["triangles"];
}>) {
  const triangle = triangles[index];
  return (
    <div key={index} style={style}>
      <Collapsible
        defaultOpen={true}
        className="border border-primary-low rounded-md mb-2 transition-colors duration-150 hover:bg-primary-low/50"
      >
        <CollapsibleTrigger className="px-3 py-1.5 w-full flex items-center justify-between">
          <p className="text-sm font-semibold">Triangle {index + 1}</p>
          <ChevronRight />
        </CollapsibleTrigger>
        <CollapsibleContent className="px-3 py-2 flex flex-wrap gap-1">
          {[triangle.node1, triangle.node2, triangle.node3].map((t, i) => (
            <ClickableNodeLabel
              key={`${index}-${i}-${t}`}
              label={t}
              variant="chip"
            />
          ))}
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
