import type {
  BaseGraphAlgorithmResult,
  ColorMap,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import { createMapIdBack } from "../../utils/mapIdBack";

import type { GraphNode } from "~/features/visualizer/types";
import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

export type JaccardSimilarityOutputData<T = string> = {
  algorithm: string;
  nodes: T[];
  similarityMatrix: number[][];
  maxSimilarity: {
    node1: T;
    node2: T;
    similarity: number;
  };
};

export type JaccardSimilarityResult<T = string> = BaseGraphAlgorithmResult & {
  data: JaccardSimilarityOutputData<T>;
};

function mapKuzuIdsToIgraphIds(
  kuzuIds: string[],
  kuzuToIgraph: Map<string, number>
): number[] {
  const igraphIds: number[] = [];
  for (const id of kuzuIds) {
    const mapped = kuzuToIgraph.get(id);
    if (mapped == null) {
      throw new Error(`Unknown node id '${id}'`);
    }
    igraphIds.push(mapped);
  }
  return igraphIds;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function _parseResult(
  IgraphToKuzu: Map<number, string>,
  nodesMap: Map<string, GraphNode>,
  kuzuNodeIds: string[],
  algorithmResult: {
    mode?: number;
    colorMap?: ColorMap;
    data?: Record<string, unknown>;
  }
): JaccardSimilarityResult {
  const { mapLabelBack } = createMapIdBack(IgraphToKuzu, nodesMap);
  const data = algorithmResult.data ?? {};
  const mode = algorithmResult.mode ?? 2;

  const colorMap: ColorMap = {};
  for (const id of kuzuNodeIds) colorMap[id] = 1;

  if (
    data.matrix instanceof Float64Array &&
    data.nodeIds instanceof Int32Array
  ) {
    const count = data.nodeIds.length;
    const nodes = Array.from(data.nodeIds, (id) => mapLabelBack(id));
    const similarityMatrix: number[][] = [];
    for (let r = 0; r < count; r++) {
      const row: number[] = [];
      for (let c = 0; c < count; c++) {
        row.push(data.matrix[r * count + c] ?? 0);
      }
      similarityMatrix.push(row);
    }
    const maxI = typeof data.maxI === "number" ? data.maxI : 0;
    const maxJ = typeof data.maxJ === "number" ? data.maxJ : 0;
    const similarity =
      typeof data.maxSimilarity === "number" ? data.maxSimilarity : 0;
    return {
      mode,
      colorMap,
      data: {
        algorithm: String(data.algorithm ?? "Jaccard Similarity"),
        nodes,
        similarityMatrix,
        maxSimilarity: {
          node1: nodes[maxI] ?? "",
          node2: nodes[maxJ] ?? "",
          similarity,
        },
      },
    };
  }

  const legacyNodes = Array.isArray(data.nodes) ? data.nodes : [];
  const legacyMatrix = Array.isArray(data.similarityMatrix)
    ? data.similarityMatrix
    : [];
  const max = isRecord(data.maxSimilarity) ? data.maxSimilarity : {};
  return {
    mode,
    colorMap,
    data: {
      algorithm: String(data.algorithm ?? "Jaccard Similarity"),
      nodes: legacyNodes.map((node) => mapLabelBack(node as string | number)),
      similarityMatrix: legacyMatrix as number[][],
      maxSimilarity: {
        node1: mapLabelBack((max.node1 as string | number) ?? 0),
        node2: mapLabelBack((max.node2 as string | number) ?? 0),
        similarity: typeof max.similarity === "number" ? max.similarity : 0,
      },
    },
  };
}

export async function igraphJaccardSimilarity(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult,
  kuzuNodeIds: string[]
): Promise<AlgorithmTimedResult<JaccardSimilarityResult>> {
  const igraphIds = mapKuzuIdsToIgraphIds(
    kuzuNodeIds,
    graphData.KuzuToIgraphMap
  );
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.jaccard_similarity(igraphIds),
    (wasmResult) =>
      _parseResult(
        graphData.IgraphToKuzuMap,
        graphData.nodesMap,
        kuzuNodeIds,
        wasmResult
      )
  );
}
