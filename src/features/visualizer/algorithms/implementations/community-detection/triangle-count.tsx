import { useMemo } from "react";

import { percent } from "../../components/percent";
import { indexTriangles, TriangleView } from "../../components/triangle-view";
import { useStore } from "../../../hooks/use-store";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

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
  const { database } = useStore();
  const graphSize = database.graph.nodes.length;
  const index = useMemo(() => indexTriangles(triangles), [triangles]);
  const top = index.ranked[0];

  const stats: [string, string][] = [
    ["Triangles", triangles.length.toLocaleString()],
    [
      "Nodes in a triangle",
      `${index.ranked.length.toLocaleString()} (${percent(graphSize > 0 ? index.ranked.length / graphSize : 0)} of nodes)`,
    ],
  ];
  if (top) stats.push(["Most triangles", `${top.label} (${top.count})`]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Triangle Count completed successfully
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
        {triangles.length > 0 ? (
          <TriangleView triangles={triangles} index={index} />
        ) : (
          <p className="text-sm text-typography-secondary">
            No triangles: no three nodes are all connected to each other.
          </p>
        )}
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            A <span className="font-medium">triangle (3-cycle)</span> is a trio
            of nodes where every pair is connected.
          </li>
          <li>
            Nodes on the left are ranked by how many triangles they belong to;
            pick one to list its triangles by the other two corners.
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
