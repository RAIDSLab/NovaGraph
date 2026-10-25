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

export type LabelPropagationOutputData = {
  algorithm?: string;
  communities: CommunityGroup[];
  membership?: Int32Array;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

export type LabelPropagationResult = BaseGraphAlgorithmResult & {
  data: LabelPropagationOutputData;
};

export async function igraphLabelPropagation(
  igraphMod: GraphModule,
  graphData: KuzuToIgraphParseResult
): Promise<AlgorithmTimedResult<LabelPropagationResult>> {
  return runTimedIgraphAlgorithm(
    igraphMod,
    (m) => m.label_propagation(),
    (wasmResult) =>
      parseMembershipResult(
        graphData,
        wasmResult,
        "communities"
      ) as LabelPropagationResult
  );
}
