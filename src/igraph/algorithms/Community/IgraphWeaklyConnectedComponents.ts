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

export type WCCOutputData = {
  algorithm: string;
  components: CommunityGroup[];
  membership?: Int32Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type WCCResult = BaseGraphAlgorithmResult & {
  data: WCCOutputData;
};

export async function igraphWeaklyConnectedComponents(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult
): Promise<AlgorithmTimedResult<WCCResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.weakly_connected_components(),
    (wasmResult) =>
      parseMembershipResult(graphData, wasmResult, "components") as WCCResult
  );
}
