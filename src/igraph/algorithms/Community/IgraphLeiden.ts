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

export type LeidenOutputData = {
  algorithm?: string;
  modularity: number; // standard modularity (resolution = 1)
  quality: number;
  communities: CommunityGroup[];
  membership?: Int32Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type LeidenResult = BaseGraphAlgorithmResult & {
  data: LeidenOutputData;
};

export async function igraphLeiden(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult,
  resolution: number
): Promise<AlgorithmTimedResult<LeidenResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.leiden(resolution),
    (wasmResult) =>
      parseMembershipResult(
        graphData,
        wasmResult,
        "communities"
      ) as LeidenResult
  );
}
