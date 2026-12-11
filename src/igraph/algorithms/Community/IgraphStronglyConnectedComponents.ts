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

export type SCCOutputData = {
  algorithm: string;
  components: CommunityGroup[];
  membership?: Int32Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type SCCResult = BaseGraphAlgorithmResult & {
  data: SCCOutputData;
};

export async function igraphStronglyConnectedComponents(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult
): Promise<AlgorithmTimedResult<SCCResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.strongly_connected_components(),
    (wasmResult) =>
      parseMembershipResult(graphData, wasmResult, "components") as SCCResult
  );
}
