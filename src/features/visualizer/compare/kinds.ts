import type {
  BaseGraphAlgorithm,
  CompareDescriptor,
  GraphAlgorithmResult,
} from "../algorithms/implementations";
import { nodeDisplayLabel } from "../layer-slice/build-label-to-id";
import {
  isAlgorithmVisualizationResult,
  type GraphNode,
  type VisualizationResponse,
} from "../types";

import {
  summarySupportsCompare,
  type AlgorithmRunSummary,
} from "./run-summary";

export type CompareKind = "node-score" | "partition";

/** A run being considered for comparison: its result plus the algorithm that produced it. */
export type CompareSubject = {
  response?: VisualizationResponse | null;
  algorithm?: BaseGraphAlgorithm | null;
  /** Compact history payload. Preferred over `response` when present. */
  summary?: AlgorithmRunSummary | null;
  /** True when this run's graphRevision still matches the live graph. */
  revisionMatches?: boolean;
};

export type NodeScore = {
  node: string;
  score: number;
};

export type PartitionMeta = {
  partitions: string[][];
  modularity?: number;
  quality?: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function resultData(
  response: VisualizationResponse | null | undefined
): Record<string, unknown> | null {
  if (!response || !isAlgorithmVisualizationResult(response)) return null;
  if (!("data" in response)) return null;
  const data = (response as GraphAlgorithmResult).data;
  return isRecord(data) ? data : null;
}

function densePayload(
  data: Record<string, unknown> | null,
  kind: CompareDescriptor["kind"]
): boolean {
  if (!data) return false;
  if (kind === "node-score") return data.scores instanceof Float64Array;
  return data.membership instanceof Int32Array;
}

/**
 * Descriptors inferred from payload shape for algorithms that have not declared
 * one. The family is derived from the field name so that inference can never
 * pair connectivity components with modularity communities.
 */
const INFERRED_DESCRIPTORS: readonly CompareDescriptor[] = [
  {
    kind: "node-score",
    family: "centrality",
    metric: "centralities",
    dataKey: "centralities",
  },
  {
    kind: "node-score",
    family: "clustering",
    metric: "coefficients",
    dataKey: "coefficients",
  },
  {
    kind: "partition",
    family: "community",
    metric: "communities",
    dataKey: "communities",
  },
  {
    kind: "partition",
    family: "connectivity",
    metric: "components",
    dataKey: "components",
  },
];

/**
 * Prefers the descriptor declared on the algorithm, falling back to payload
 * inference so an algorithm that forgets to declare one still behaves sensibly.
 * Either way the payload must actually be present.
 */
export function getCompareDescriptor(
  subject: CompareSubject
): CompareDescriptor | null {
  const data = resultData(subject.response);
  const declared = subject.algorithm?.compare;
  if (declared) {
    if (summarySupportsCompare(subject.algorithm, subject.summary)) {
      return declared;
    }
    if (
      data &&
      (Array.isArray(data[declared.dataKey]) ||
        densePayload(data, declared.kind))
    ) {
      return declared;
    }
  }

  if (!data) return null;

  for (const inferred of INFERRED_DESCRIPTORS) {
    if (Array.isArray(data[inferred.dataKey])) {
      return {
        ...inferred,
        metric: subject.algorithm?.title ?? inferred.metric,
      };
    }
  }
  return null;
}

export function getCompareKind(subject: CompareSubject): CompareKind | null {
  return getCompareDescriptor(subject)?.kind ?? null;
}

export function canCompare(
  previous: CompareSubject,
  current: CompareSubject
): boolean {
  const prev = getCompareDescriptor(previous);
  const curr = getCompareDescriptor(current);
  if (prev == null || curr == null) return false;
  return prev.kind === curr.kind && prev.family === curr.family;
}

/** Raw score deltas only carry meaning when both runs measure the same thing. */
export function isSameMetric(
  previous: CompareSubject,
  current: CompareSubject
): boolean {
  const prev = getCompareDescriptor(previous);
  const curr = getCompareDescriptor(current);
  return prev != null && curr != null && prev.metric === curr.metric;
}

export function extractNodeScores(data: unknown): NodeScore[] {
  if (!isRecord(data)) return [];

  if (Array.isArray(data.centralities)) {
    return data.centralities
      .filter(
        (item): item is { node: string; centrality: number } =>
          isRecord(item) &&
          typeof item.node === "string" &&
          typeof item.centrality === "number"
      )
      .map((item) => ({ node: item.node, score: item.centrality }));
  }

  if (Array.isArray(data.coefficients)) {
    return data.coefficients
      .filter(
        (item): item is { node: string; value: number } =>
          isRecord(item) &&
          typeof item.node === "string" &&
          typeof item.value === "number"
      )
      .map((item) => ({ node: item.node, score: item.value }));
  }

  return [];
}

/**
 * Compare results are keyed by igraph display labels. Resolving them against
 * the live graph both surfaces nodes that no longer exist and yields the Kuzu
 * ids the canvas overlay needs. The map is injected so this module stays free
 * of store dependencies.
 */
export type ResolvedScores = {
  resolved: { id: string; label: string; score: number }[];
  missingLabels: string[];
};

export function resolveScoreNodes(
  scores: NodeScore[],
  labelToId: Map<string, string>
): ResolvedScores {
  const resolved: ResolvedScores["resolved"] = [];
  const missingLabels: string[] = [];

  for (const item of scores) {
    const id = labelToId.get(item.node);
    if (id == null) {
      missingLabels.push(item.node);
      continue;
    }
    resolved.push({ id, label: item.node, score: item.score });
  }

  return { resolved, missingLabels };
}

export type ResolvedPartitions = {
  /** Node ids per community, preserving community order. */
  resolved: string[][];
  missingLabels: string[];
};

export function resolvePartitionNodes(
  meta: PartitionMeta,
  labelToId: Map<string, string>
): ResolvedPartitions {
  const resolved: string[][] = [];
  const missingLabels: string[] = [];

  for (const group of meta.partitions) {
    const ids: string[] = [];
    for (const label of group) {
      const id = labelToId.get(label);
      if (id == null) {
        missingLabels.push(label);
        continue;
      }
      ids.push(id);
    }
    resolved.push(ids);
  }

  return { resolved, missingLabels };
}

export function extractPartitions(data: unknown): PartitionMeta {
  if (!isRecord(data)) return { partitions: [] };

  const raw = Array.isArray(data.communities)
    ? data.communities
    : Array.isArray(data.components)
      ? data.components
      : [];

  const partitions = raw
    .filter((group): group is unknown[] => Array.isArray(group))
    .map((group) =>
      group.filter((node): node is string => typeof node === "string")
    );

  return {
    partitions,
    modularity:
      typeof data.modularity === "number" ? data.modularity : undefined,
    quality: typeof data.quality === "number" ? data.quality : undefined,
  };
}

export type MaterializedScores = {
  scores: NodeScore[];
  missingLabels: string[];
};

function idIndex(nodes: GraphNode[]): Map<string, GraphNode> {
  const map = new Map<string, GraphNode>();
  for (const node of nodes) map.set(node.id, node);
  return map;
}

/**
 * When the run still matches the live graph, zip by Cosmograph index.
 * After the graph changes, align through the stored node ids and mark misses.
 */
export function materializeNodeScores(
  scores: Float64Array,
  nodeIds: string[] | undefined,
  nodes: GraphNode[],
  revisionMatches: boolean
): MaterializedScores {
  const out: NodeScore[] = [];
  const missingLabels: string[] = [];
  if (revisionMatches || !nodeIds) {
    const n = Math.min(scores.length, nodes.length);
    for (let i = 0; i < n; i++) {
      out.push({ node: nodeDisplayLabel(nodes[i]), score: scores[i] });
    }
    if (scores.length > nodes.length && nodeIds) {
      for (let i = nodes.length; i < scores.length; i++) {
        missingLabels.push(nodeIds[i] ?? String(i));
      }
    }
    return { scores: out, missingLabels };
  }

  const byId = idIndex(nodes);
  const n = Math.min(scores.length, nodeIds.length);
  for (let i = 0; i < n; i++) {
    const node = byId.get(nodeIds[i]);
    if (!node) {
      missingLabels.push(nodeIds[i]);
      continue;
    }
    out.push({ node: nodeDisplayLabel(node), score: scores[i] });
  }
  return { scores: out, missingLabels };
}

export function materializePartitions(
  membership: Int32Array,
  nodeIds: string[] | undefined,
  nodes: GraphNode[],
  revisionMatches: boolean,
  modularity?: number,
  quality?: number
): { meta: PartitionMeta; missingLabels: string[] } {
  const groups = new Map<number, string[]>();
  const missingLabels: string[] = [];
  const push = (community: number, label: string) => {
    const bucket = groups.get(community);
    if (bucket) bucket.push(label);
    else groups.set(community, [label]);
  };

  if (revisionMatches || !nodeIds) {
    const n = Math.min(membership.length, nodes.length);
    for (let i = 0; i < n; i++) push(membership[i], nodeDisplayLabel(nodes[i]));
    if (nodeIds && membership.length > nodes.length) {
      for (let i = nodes.length; i < membership.length; i++) {
        missingLabels.push(nodeIds[i] ?? String(i));
      }
    }
  } else {
    const byId = idIndex(nodes);
    const n = Math.min(membership.length, nodeIds.length);
    for (let i = 0; i < n; i++) {
      const node = byId.get(nodeIds[i]);
      if (!node) {
        missingLabels.push(nodeIds[i]);
        continue;
      }
      push(membership[i], nodeDisplayLabel(node));
    }
  }

  const partitions = [...groups.keys()]
    .sort((a, b) => a - b)
    .map((id) => groups.get(id) ?? []);
  return {
    meta: { partitions, modularity, quality },
    missingLabels,
  };
}
