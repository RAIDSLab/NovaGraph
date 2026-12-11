import type {
  BaseGraphAlgorithmResult,
  GraphModule,
  KuzuToIgraphParseResult,
} from "../../types";
import {
  parseMembershipResult,
  type CommunityGroup,
} from "../../utils/denseResult";

import { runTimedIgraphAlgorithm } from "~/igraph/utils/runIgraphAlgo";
import type { AlgorithmTimedResult } from "~/igraph/utils/runIgraphAlgo";

export type FastGreedyOutputData = {
  algorithm?: string;
  modularity: number;
  communities: CommunityGroup[];
  membership?: Int32Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type FastGreedyResult = BaseGraphAlgorithmResult & {
  data: FastGreedyOutputData;
};

export async function igraphFastGreedy(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult
): Promise<AlgorithmTimedResult<FastGreedyResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.fast_greedy(),
    (wasmResult) =>
      parseMembershipResult(
        graphData,
        wasmResult,
        "communities"
      ) as FastGreedyResult
  );
}
