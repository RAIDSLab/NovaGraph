import type {
  BaseGraphAlgorithmResult,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import { createMapIdBack, mapColorMapIds } from "../../utils/mapIdBack";

import type { GraphNode } from "~/features/visualizer/types";
import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

// Inferred from src/wasm/algorithms/path-finding.cpp (dfs)
export type DFSOutputData<T = string> = {
  algorithm: string;
  source: T;
  nodesFound: number;
  subtrees: { num: number; tree: T[] }[];
  /** Visited nodes in discovery order; the source comes first. */
  treeNodes: T[];
  /** treeParents[i] is the index in treeNodes of node i's parent, -1 for the source. */
  treeParents: number[];
};

export type DFSResult<T = string> = BaseGraphAlgorithmResult & {
  data: DFSOutputData<T>;
};

function _parseResult(
  IgraphToKuzu: Map<number, string>,
  nodesMap: Map<string, GraphNode>,
  algorithmResult: DFSResult<number>
): DFSResult {
  const { mapIdBack, mapLabelBack } = createMapIdBack(IgraphToKuzu, nodesMap);

  const { data, mode, colorMap = {} } = algorithmResult;

  const subtrees = data.subtrees.map((s) => ({
    num: s.num,
    tree: s.tree.map((nodeId: string | number) => mapLabelBack(nodeId)),
  }));

  return {
    mode,
    colorMap: mapColorMapIds(colorMap, mapIdBack),
    data: {
      algorithm: data.algorithm ?? "Depth-First Search",
      source: mapLabelBack(data.source),
      nodesFound: data.nodesFound,
      subtrees,
      treeNodes: (data.treeNodes ?? []).map((nodeId: string | number) =>
        mapLabelBack(nodeId)
      ),
      treeParents: data.treeParents ?? [],
    },
  };
}

export async function igraphDFS(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult,
  kuzuSourceID: string
): Promise<AlgorithmTimedResult<DFSResult>> {
  const igraphID = graphData.KuzuToIgraphMap.get(kuzuSourceID);

  if (igraphID == null) {
    throw new Error(`Source node "${kuzuSourceID}" not found in graph data`);
  }

  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.dfs(igraphID),
    (wasmResult) =>
      _parseResult(graphData.IgraphToKuzuMap, graphData.nodesMap, wasmResult)
  );
}
