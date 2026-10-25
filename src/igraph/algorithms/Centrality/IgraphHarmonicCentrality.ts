import type {
  BaseGraphAlgorithmResult,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import { parseScoreResult } from "../../utils/denseResult";

import type { CentralityItem } from "./util";

import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

export type HarmonicCentralityOutputData<T = string> = {
  algorithm: string;
  centralities: CentralityItem<T>[];
  scores?: Float64Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type HarmonicCentralityResult<T = string> = BaseGraphAlgorithmResult & {
  data: HarmonicCentralityOutputData<T>;
};

export async function igraphHarmonicCentrality(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult
): Promise<AlgorithmTimedResult<HarmonicCentralityResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.harmonic_centrality(),
    (wasmResult) =>
      parseScoreResult(graphData, wasmResult, {
        listKey: "centralities",
        valueKey: "centrality",
        visual: "size",
      }) as HarmonicCentralityResult
  );
}
