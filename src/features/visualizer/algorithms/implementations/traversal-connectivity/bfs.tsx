import { useMemo } from "react";

import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";
import { AlgorithmOutputShell } from "../../components/algorithm-output-shell";
import { ClickableNodeLabel } from "../../components/clickable-node-label";
import { BfsLayersView } from "../../components/bfs-layers-view";
import { useStore } from "../../../hooks/use-store";

import { createAlgorithmSelectInput } from "~/features/visualizer/inputs";
import { bfsSliceSteps } from "~/features/visualizer/layer-slice";
import type { BFSOutputData } from "~/igraph/algorithms/PathFinding/IgraphBFS";

export const bfs = createGraphAlgorithm<BFSOutputData>({
  id: "bfs",
  title: "Breadth-First Search",
  description:
    "Traverses the graph from a source by exploring all neighbors level by level. It continues until every node reachable from the source is visited.",
  ai: {
    questions: [
      "Which nodes can be reached from a start node, and how many hops away?",
      "Explore outward from one node, layer by layer",
    ],
  },
  inputs: [
    createAlgorithmSelectInput({
      id: "bfs-start-node",
      key: "start_node",
      displayName: "Start Node",
      source: "nodes",
      required: true,
    }),
  ],
  wasmFunction: async (igraphController, [arg1]) => {
    return await igraphController.bfs(arg1);
  },
  output: (props) => <BFS {...props} />,
  buildSliceSteps: bfsSliceSteps,
});

function BFS(props: GraphAlgorithmResult<BFSOutputData>) {
  const { source, nodesFound, layers } = props.data;
  const { database } = useStore();
  const graphSize = database.graph.nodes.length;

  const largest = useMemo(() => {
    let best = layers[0];
    for (const layer of layers) {
      if (
        layer.index > 0 &&
        (best.index === 0 || layer.layer.length > best.layer.length)
      ) {
        best = layer;
      }
    }
    return best;
  }, [layers]);

  const share = graphSize > 0 ? (nodesFound / graphSize) * 100 : 0;
  const stats: [string, string][] = [
    ["Source", source],
    [
      "Reached",
      `${nodesFound.toLocaleString()} (${share > 0 && share < 1 ? "<1" : Math.round(share)}% of nodes)`,
    ],
    ["Farthest", `${Math.max(0, layers.length - 1)} hops`],
  ];
  if (largest && largest.index > 0) {
    stats.push([
      "Largest layer",
      `${largest.index} (${largest.layer.length.toLocaleString()} nodes)`,
    ]);
  }

  return (
    <AlgorithmOutputShell
      header={
        <>
          <p className="font-medium text-sm text-positive">
            ✓ BFS completed successfully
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
        </>
      }
      body={
        <div className="flex min-h-0 flex-1 flex-col border-t border-t-border pt-3 isolate">
          {layers.length <= 1 ? (
            <p className="text-sm text-typography-secondary">
              No other node can be reached from{" "}
              <ClickableNodeLabel label={source} variant="inline" /> along the
              edge directions. Pick a start node with outgoing edges.
            </p>
          ) : (
            <BfsLayersView
              key={`${source}-${nodesFound}`}
              layers={layers}
              nodesFound={nodesFound}
            />
          )}
        </div>
      }
      footer={
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            Breadth-First Search (BFS) explores the graph layer by layer,
            starting from <span className="font-medium">{source}</span>,
            visiting all nearby nodes before moving farther away.
          </li>
          <li>
            Layer <span className="font-medium">k</span> holds the nodes exactly
            k hops from the source, so the layer number is the{" "}
            <span className="font-medium">shortest distance in hops</span> (edge
            weights are ignored).
          </li>
          <li>
            <span className="font-medium">{nodesFound}</span> nodes were reached
            in <span className="font-medium">{layers.length}</span> layers. Pick
            a layer on the left to list its nodes; a bar shows the layer&apos;s
            size.
          </li>
          <li>
            Nodes in no layer are not reachable from{" "}
            <span className="font-medium">{source}</span> along the edge
            directions.
          </li>
        </ul>
      }
    />
  );
}
