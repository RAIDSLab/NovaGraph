import { useMemo } from "react";

import type { BaseGraphAlgorithm } from "../algorithms/implementations";
import { buildLabelToIdMap } from "../layer-slice";
import type { GraphNode, VisualizationResponse } from "../types";

import type { AlgorithmRunSummary } from "./run-summary";
import {
  agreedPartitionNodes,
  buildNodeScoreDiffOverlay,
  buildPartitionDiffOverlay,
  missingScoreLabels,
  type DiffOverlay,
} from "./diff-overlay";
import {
  canCompare,
  extractNodeScores,
  extractPartitions,
  getCompareDescriptor,
  isSameMetric,
  materializeNodeScores,
  materializePartitions,
  resultData,
  type CompareKind,
  type CompareSubject,
} from "./kinds";
import { compareNodeScores, type NodeScoreCompareResult } from "./node-score";
import { comparePartitions, type PartitionCompareResult } from "./partition";

export type CompareComputation = {
  kind: CompareKind;
  /** Raw score deltas are only shown when both runs measure the same thing. */
  sameMetric: boolean;
  nodeScore: NodeScoreCompareResult | null;
  partition: PartitionCompareResult | null;
  diff: DiffOverlay;
};

export type CompareInput = {
  previousResponse?: VisualizationResponse | null;
  previousSummary?: AlgorithmRunSummary | null;
  previousAlgorithm?: BaseGraphAlgorithm | null;
  previousRevisionMatches?: boolean;
  currentResponse?: VisualizationResponse | null;
  currentAlgorithm?: BaseGraphAlgorithm | null;
  currentRevisionMatches?: boolean;
  nodes: GraphNode[];
};

function subjectScores(
  subject: CompareSubject,
  nodes: GraphNode[]
): { scores: ReturnType<typeof extractNodeScores>; missingLabels: string[] } {
  const summary = subject.summary;
  if (summary?.scores) {
    return materializeNodeScores(
      summary.scores,
      summary.nodeIds,
      nodes,
      subject.revisionMatches === true
    );
  }
  const data = resultData(subject.response);
  if (data?.scores instanceof Float64Array) {
    return materializeNodeScores(
      data.scores,
      undefined,
      nodes,
      subject.revisionMatches !== false
    );
  }
  return { scores: extractNodeScores(data), missingLabels: [] };
}

function subjectPartitions(subject: CompareSubject, nodes: GraphNode[]) {
  const summary = subject.summary;
  if (summary?.membership) {
    return materializePartitions(
      summary.membership,
      summary.nodeIds,
      nodes,
      subject.revisionMatches === true,
      summary.modularity,
      summary.quality
    );
  }
  const data = resultData(subject.response);
  if (data?.membership instanceof Int32Array) {
    return materializePartitions(
      data.membership,
      undefined,
      nodes,
      subject.revisionMatches !== false,
      typeof data.modularity === "number" ? data.modularity : undefined,
      typeof data.quality === "number" ? data.quality : undefined
    );
  }
  return {
    meta: extractPartitions(data),
    missingLabels: [] as string[],
  };
}

function computeCompare(input: CompareInput): CompareComputation | null {
  const previous: CompareSubject = {
    response: input.previousResponse,
    summary: input.previousSummary,
    algorithm: input.previousAlgorithm,
    revisionMatches: input.previousRevisionMatches,
  };
  const current: CompareSubject = {
    response: input.currentResponse,
    algorithm: input.currentAlgorithm,
    revisionMatches: input.currentRevisionMatches,
  };

  if (!canCompare(previous, current)) return null;

  const descriptor = getCompareDescriptor(current);
  if (!descriptor) return null;

  const labelToId = buildLabelToIdMap(input.nodes);

  if (descriptor.kind === "node-score") {
    const prevScores = subjectScores(previous, input.nodes);
    const currScores = subjectScores(current, input.nodes);
    const nodeScore = compareNodeScores(prevScores.scores, currScores.scores);
    const diff = buildNodeScoreDiffOverlay(nodeScore, labelToId);
    diff.missingLabels.push(
      ...prevScores.missingLabels,
      ...currScores.missingLabels,
      ...missingScoreLabels(prevScores.scores, labelToId)
    );

    return {
      kind: "node-score",
      sameMetric: isSameMetric(previous, current),
      nodeScore,
      partition: null,
      diff: {
        ...diff,
        missingLabels: [...new Set(diff.missingLabels)],
      },
    };
  }

  const prevPartitions = subjectPartitions(previous, input.nodes);
  const currPartitions = subjectPartitions(current, input.nodes);
  const partition = comparePartitions(prevPartitions.meta, currPartitions.meta);
  const diff = buildPartitionDiffOverlay(
    partition,
    agreedPartitionNodes(prevPartitions.meta.partitions, partition),
    labelToId
  );
  diff.missingLabels.push(
    ...prevPartitions.missingLabels,
    ...currPartitions.missingLabels
  );

  return {
    kind: "partition",
    sameMetric: isSameMetric(previous, current),
    nodeScore: null,
    partition,
    diff: {
      ...diff,
      missingLabels: [...new Set(diff.missingLabels)],
    },
  };
}

/**
 * Shared by the compare panel and the canvas overlay so both read the same
 * numbers. Recomputed only when a run or the node set changes.
 */
export function useCompareComputation(
  input: CompareInput
): CompareComputation | null {
  const {
    previousResponse,
    previousSummary,
    previousAlgorithm,
    previousRevisionMatches,
    currentResponse,
    currentAlgorithm,
    currentRevisionMatches,
    nodes,
  } = input;

  return useMemo(
    () =>
      computeCompare({
        previousResponse,
        previousSummary,
        previousAlgorithm,
        previousRevisionMatches,
        currentResponse,
        currentAlgorithm,
        currentRevisionMatches,
        nodes,
      }),
    [
      previousResponse,
      previousSummary,
      previousAlgorithm,
      previousRevisionMatches,
      currentResponse,
      currentAlgorithm,
      currentRevisionMatches,
      nodes,
    ]
  );
}
