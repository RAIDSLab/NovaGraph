import type {
  BaseGraphAlgorithmResult,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import { parseScoreResult } from "../../utils/denseResult";

import type { CentralityItem } from "./util";

import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

export type DegreeCentralityOutputData<T = string> = {
  algorithm: string;
  centralities: CentralityItem<T>[];
  scores?: Float64Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type DegreeCentralityResult<T = string> = BaseGraphAlgorithmResult & {
  data: DegreeCentralityOutputData<T>;
};

export async function igraphDegreeCentrality(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult
): Promise<AlgorithmTimedResult<DegreeCentralityResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.degree_centrality(),
    (wasmResult) =>
      parseScoreResult(graphData, wasmResult, {
        listKey: "centralities",
        valueKey: "centrality",
        visual: "size",
      }) as DegreeCentralityResult
  );
}
