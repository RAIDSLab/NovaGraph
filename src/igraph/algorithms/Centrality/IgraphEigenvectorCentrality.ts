import type {
  BaseGraphAlgorithmResult,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import { parseScoreResult } from "../../utils/denseResult";

import type { CentralityItem } from "./util";

import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

export type EigenvectorCentralityOutputData<T = string> = {
  algorithm: string;
  eigenvalue: number;
  centralities: CentralityItem<T>[];
  scores?: Float64Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type EigenvectorCentralityResult<T = string> =
  BaseGraphAlgorithmResult & {
    data: EigenvectorCentralityOutputData<T>;
  };

export async function igraphEigenvectorCentrality(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult
): Promise<AlgorithmTimedResult<EigenvectorCentralityResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.eigenvector_centrality(),
    (wasmResult) =>
      parseScoreResult(graphData, wasmResult, {
        listKey: "centralities",
        valueKey: "centrality",
        visual: "size",
      }) as EigenvectorCentralityResult
  );
}
