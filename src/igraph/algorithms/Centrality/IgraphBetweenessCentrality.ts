import type {
  BaseGraphAlgorithmResult,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import { parseScoreResult } from "../../utils/denseResult";

import type { CentralityItem } from "./util";

import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

export type BetweennessCentralityOutputData<T = string> = {
  algorithm: string;
  centralities: CentralityItem<T>[];
  scores?: Float64Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type BetweennessCentralityResult<T = string> =
  BaseGraphAlgorithmResult & {
    data: BetweennessCentralityOutputData<T>;
  };

export async function igraphBetweennessCentrality(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult
): Promise<AlgorithmTimedResult<BetweennessCentralityResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.betweenness_centrality(),
    (wasmResult) =>
      parseScoreResult(graphData, wasmResult, {
        listKey: "centralities",
        valueKey: "centrality",
        visual: "size",
      }) as BetweennessCentralityResult
  );
}
