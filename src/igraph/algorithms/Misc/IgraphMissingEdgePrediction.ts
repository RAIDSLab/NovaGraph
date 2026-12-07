import type {
  BaseGraphAlgorithmResult,
  ColorMap,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import { createMapIdBack } from "../../utils/mapIdBack";

import { selectTopKIndices } from "~/features/visualizer/algorithms/components/select-top-k";
import { MISSING_EDGE_TOP_N } from "~/features/visualizer/result-caps";
import type { GraphNode } from "~/features/visualizer/types";
import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

export type PredictedEdge<T = string> = {
  from: T;
  to: T;
  probability: string;
};

export type MissingEdgePredictionOutputData<T = string> = {
  algorithm: string;
  predictedEdges: PredictedEdge<T>[];
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type MissingEdgePredictionResult<T = string> =
  BaseGraphAlgorithmResult & {
    data: MissingEdgePredictionOutputData<T>;
  };

type RawEdge = { from: number; to: number; probability: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function formatProbability(probability: number): string {
  return `${(probability * 100).toFixed(3)}%`;
}

function parseProbability(value: unknown): number {
  if (typeof value === "number") return value > 1 ? value / 100 : value;
  if (typeof value !== "string") return 0;
  const parsed = Number.parseFloat(value.replace("%", ""));
  if (!Number.isFinite(parsed)) return 0;
  return value.includes("%") ? parsed / 100 : parsed;
}

function takeTopEdges(
  edges: RawEdge[],
  totalCount: number
): {
  edges: RawEdge[];
  shownCount: number;
  totalCount: number;
  truncated: boolean;
} {
  const indices = selectTopKIndices(
    edges.length,
    MISSING_EDGE_TOP_N,
    (index) => edges[index].probability
  );
  const kept = indices.map((index) => edges[index]);
  return {
    edges: kept,
    shownCount: kept.length,
    totalCount,
    truncated: totalCount > kept.length,
  };
}

function _parseResult(
  IgraphToKuzu: Map<number, string>,
  nodesMap: Map<string, GraphNode>,
  algorithmResult: { mode?: number; data?: Record<string, unknown> }
): MissingEdgePredictionResult {
  const { mapIdBack, mapLabelBack } = createMapIdBack(IgraphToKuzu, nodesMap);
  const data = algorithmResult.data ?? {};
  const raw: RawEdge[] = [];

  if (
    data.from instanceof Int32Array &&
    data.to instanceof Int32Array &&
    data.prob instanceof Float64Array
  ) {
    const n = Math.min(data.from.length, data.to.length, data.prob.length);
    for (let i = 0; i < n; i++) {
      raw.push({
        from: data.from[i],
        to: data.to[i],
        probability: data.prob[i],
      });
    }
  } else if (Array.isArray(data.predictedEdges)) {
    for (const edge of data.predictedEdges) {
      if (!isRecord(edge)) continue;
      const from =
        typeof edge.from === "number" ? edge.from : Number(edge.from);
      const to = typeof edge.to === "number" ? edge.to : Number(edge.to);
      if (!Number.isInteger(from) || !Number.isInteger(to)) continue;
      raw.push({ from, to, probability: parseProbability(edge.probability) });
    }
  }

  const totalCount =
    typeof data.totalCount === "number" ? data.totalCount : raw.length;
  const capped = takeTopEdges(raw, totalCount);

  const colorMap: ColorMap = {};
  const predictedEdges = capped.edges.map((edge) => {
    const fromId = mapIdBack(edge.from);
    const toId = mapIdBack(edge.to);
    colorMap[fromId] = 0.5;
    colorMap[toId] = 0.5;
    colorMap[`${fromId}-${toId}`] = 0;
    return {
      from: mapLabelBack(edge.from),
      to: mapLabelBack(edge.to),
      probability: formatProbability(edge.probability),
    };
  });

  return {
    mode: algorithmResult.mode ?? 2,
    colorMap,
    data: {
      algorithm: String(data.algorithm ?? "HRG Missing Edge Prediction"),
      predictedEdges,
      shownCount: capped.shownCount,
      totalCount: capped.totalCount,
      truncated: capped.truncated,
    },
  };
}

export async function igraphMissingEdgePrediction(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult,
  sampleSize: number,
  numBins: number
): Promise<AlgorithmTimedResult<MissingEdgePredictionResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.missing_edge_prediction(sampleSize, numBins),
    (wasmResult) =>
      _parseResult(graphData.IgraphToKuzuMap, graphData.nodesMap, wasmResult)
  );
}
