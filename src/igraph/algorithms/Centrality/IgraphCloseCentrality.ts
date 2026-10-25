import type {
  BaseGraphAlgorithmResult,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import { parseScoreResult } from "../../utils/denseResult";

import type { CentralityItem } from "./util";

import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

export type ClosenessCentralityOutputData<T = string> = {
  algorithm: string;
  centralities: CentralityItem<T>[];
  scores?: Float64Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type ClosenessCentralityResult<T = string> = BaseGraphAlgorithmResult & {
  data: ClosenessCentralityOutputData<T>;
};

export async function igraphClosenessCentrality(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult
): Promise<AlgorithmTimedResult<ClosenessCentralityResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.closeness_centrality(),
    (wasmResult) =>
      parseScoreResult(graphData, wasmResult, {
        listKey: "centralities",
        valueKey: "centrality",
        visual: "size",
      }) as ClosenessCentralityResult
  );
}
