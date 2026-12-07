import type {
  BaseGraphAlgorithmResult,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import { parseScoreResult } from "../../utils/denseResult";

import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

export type LocalClusteringCoefficientOutputData<T = string> = {
  algorithm: string;
  global_coefficient: number; // 4 dp, transitivity = 3 * triangles / connected triples
  average_coefficient: number; // 4 dp, mean of local coefficients (degree < 2 -> 0)
  coefficients: {
    node: T;
    value: number;
  }[];
  scores?: Float64Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type LocalClusteringCoefficientResult<T = string> =
  BaseGraphAlgorithmResult & {
    data: LocalClusteringCoefficientOutputData<T>;
  };

export async function igraphLocalClusteringCoefficient(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult
): Promise<AlgorithmTimedResult<LocalClusteringCoefficientResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.local_clustering_coefficient(),
    (wasmResult) =>
      parseScoreResult(graphData, wasmResult, {
        listKey: "coefficients",
        valueKey: "value",
        visual: "shade",
      }) as LocalClusteringCoefficientResult
  );
}
