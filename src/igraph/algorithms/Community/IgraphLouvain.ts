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

export type LouvainOutputData = {
  algorithm: string;
  modularity: number;
  communities: CommunityGroup[];
  membership?: Int32Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type LouvainResult = BaseGraphAlgorithmResult & {
  data: LouvainOutputData;
};

export async function igraphLouvain(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult,
  resolution: number
): Promise<AlgorithmTimedResult<LouvainResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.louvain(resolution),
    (wasmResult) =>
      parseMembershipResult(
        graphData,
        wasmResult,
        "communities"
      ) as LouvainResult
  );
}
