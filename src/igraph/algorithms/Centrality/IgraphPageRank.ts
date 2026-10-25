import type {
  BaseGraphAlgorithmResult,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import { parseScoreResult } from "../../utils/denseResult";

import type { CentralityItem } from "./util";

import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

export type PageRankOutputData<T = string> = {
  algorithm: string;
  damping: string;
  centralities: CentralityItem<T>[];
  scores?: Float64Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type PageRankResult<T = string> = BaseGraphAlgorithmResult & {
  data: PageRankOutputData<T>;
};

function _parseResult(
  graphData: KuzuToIgraphParseResult,
  algorithmResult: Parameters<typeof parseScoreResult>[1]
): PageRankResult {
  return parseScoreResult(graphData, algorithmResult, {
    listKey: "centralities",
    valueKey: "centrality",
    visual: "size",
  }) as PageRankResult;
}

export async function igraphPageRank(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult,
  damping: number
): Promise<AlgorithmTimedResult<PageRankResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.pagerank(damping),
    (wasmResult) => _parseResult(graphData, wasmResult)
  );
}
