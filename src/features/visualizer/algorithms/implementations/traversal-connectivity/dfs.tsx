import { useMemo } from "react";

import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";
import { AlgorithmOutputShell } from "../../components/algorithm-output-shell";
import { buildDfsTree } from "../../components/dfs-tree";
import { DfsTreeView } from "../../components/dfs-tree-view";

import { createAlgorithmSelectInput } from "~/features/visualizer/inputs";
import { dfsSliceSteps } from "~/features/visualizer/layer-slice";
import type { DFSOutputData } from "~/igraph/algorithms/PathFinding/IgraphDFS";

export const dfs = createGraphAlgorithm<DFSOutputData>({
  id: "dfs",
  title: "Depth-First Search",
  description:
    "Traverses the graph from a source by exploring as far as possible along one branch before backtracking. It continues until every node reachable from the source is visited.",
  ai: {
    questions: [
      "Explore as deep as possible from one node before backtracking",
    ],
  },
  inputs: [
    createAlgorithmSelectInput({
      id: "dfs-start-node",
      key: "start_node",
      displayName: "Start Node",
      source: "nodes",
      required: true,
    }),
  ],
  wasmFunction: async (igraphController, [arg1]) => {
    return await igraphController.dfs(arg1);
  },
  output: (props) => <DFS {...props} />,
  buildSliceSteps: dfsSliceSteps,
});

function DFS(props: GraphAlgorithmResult<DFSOutputData>) {
  const { source, nodesFound, treeNodes, treeParents } = props.data;
  const tree = useMemo(
    () => buildDfsTree(treeNodes, treeParents),
    [treeNodes, treeParents]
  );
  const rootBranches = tree.children[0]?.length ?? 0;

  const stats: [string, number | string][] = [
    ["Source", source],
    ["Nodes found", nodesFound],
    ["Branches from source", rootBranches],
    ["Max depth", tree.maxDepth],
    ["Leaves", tree.leafCount],
  ];

  return (
    <AlgorithmOutputShell
      header={
        <>
          <p className="font-medium text-sm text-positive">
            ✓ DFS completed successfully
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
        <div className="flex min-h-0 flex-1 flex-col border-t border-t-border pt-3">
          {tree.labels.length === 0 ? (
            <p className="text-sm text-typography-secondary">
              No tree to show. Run DFS again to load it.
            </p>
          ) : (
            <DfsTreeView key={`${source}-${tree.labels.length}`} tree={tree} />
          )}
        </div>
      }
      footer={
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            Depth-First Search (DFS) explores as deep as possible along each
            path from <span className="font-medium">{source}</span> before
            backtracking and continuing with other branches.
          </li>
          <li>
            The tree shows which node first reached each node.{" "}
            <span className="font-medium">{nodesFound}</span> nodes were
            reached, the deepest at depth{" "}
            <span className="font-medium">{tree.maxDepth}</span>.
          </li>
          <li>
            A row with arrows is a chain where each node has one child. The
            leaves of a node are grouped in one row.
          </li>
          <li>
            DFS does{" "}
            <span className="font-medium">not guarantee shortest paths</span>:
            the depth of a node in this tree can be larger than its distance
            from the source. Use BFS for distances.
          </li>
        </ul>
      }
    />
  );
}
