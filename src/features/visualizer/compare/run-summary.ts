import type { BaseGraphAlgorithm } from "../algorithms/implementations";

export type AlgorithmRunSummary = {
  mode: number;
  scores?: Float64Array;
  membership?: Int32Array;
  /** Kuzu ids in the same order as `scores` / `membership` when the run was computed. */
  nodeIds: string[];
  modularity?: number;
  quality?: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Keep the compact arrays Compare needs and drop output-table object graphs. */
export function summarizeAlgorithmResult(
  response: { mode: number; data?: unknown },
  nodeIds: string[]
): AlgorithmRunSummary {
  const data = isRecord(response.data) ? response.data : {};
  const summary: AlgorithmRunSummary = {
    mode: response.mode,
    nodeIds,
  };
  if (data.scores instanceof Float64Array) summary.scores = data.scores;
  if (data.membership instanceof Int32Array)
    summary.membership = data.membership;
  if (typeof data.modularity === "number") summary.modularity = data.modularity;
  if (typeof data.quality === "number") summary.quality = data.quality;
  return summary;
}

export function summarySupportsCompare(
  algorithm: BaseGraphAlgorithm | null | undefined,
  summary: AlgorithmRunSummary | null | undefined
): boolean {
  const kind = algorithm?.compare?.kind;
  if (!summary || !kind) return false;
  if (kind === "node-score") return summary.scores instanceof Float64Array;
  if (kind === "partition") return summary.membership instanceof Int32Array;
  return false;
}
