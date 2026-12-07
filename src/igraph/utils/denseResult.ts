import type { ColorMap, KuzuToIgraphParseResult, SizeMap } from "../types";

import { displayLabelForNode } from "./parseKuzuToIgraphInput";

import { OUTPUT_TABLE_CAP } from "~/features/visualizer/result-caps";
import { selectTopKIndices } from "~/features/visualizer/algorithms/components/select-top-k";

export type CommunityGroup = {
  id: number;
  size: number;
  members: string[];
  truncated: boolean;
};

export type ScoreTableItem = {
  node: string;
  centrality?: number;
  value?: number;
};

type WasmRecord = {
  mode?: number;
  scores?: Float64Array;
  sizes?: Float32Array;
  nodeColor?: Float32Array;
  membership?: Int32Array;
  colorMap?: ColorMap;
  sizeMap?: SizeMap;
  data?: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function scatterFloat64(
  source: ArrayLike<number>,
  cosmographIndex: ArrayLike<number>,
  length: number
): Float64Array {
  const out = new Float64Array(length);
  const n = Math.min(source.length, cosmographIndex.length);
  for (let i = 0; i < n; i++) {
    const dest = cosmographIndex[i];
    if (dest >= 0 && dest < length) out[dest] = source[i];
  }
  return out;
}

export function scatterFloat32(
  source: ArrayLike<number>,
  cosmographIndex: ArrayLike<number>,
  length: number
): Float32Array {
  const out = new Float32Array(length);
  const n = Math.min(source.length, cosmographIndex.length);
  for (let i = 0; i < n; i++) {
    const dest = cosmographIndex[i];
    if (dest >= 0 && dest < length) out[dest] = source[i];
  }
  return out;
}

export function scatterInt32(
  source: ArrayLike<number>,
  cosmographIndex: ArrayLike<number>,
  length: number
): Int32Array {
  const out = new Int32Array(length);
  const n = Math.min(source.length, cosmographIndex.length);
  for (let i = 0; i < n; i++) {
    const dest = cosmographIndex[i];
    if (dest >= 0 && dest < length) out[dest] = source[i];
  }
  return out;
}

function alignment(graph: KuzuToIgraphParseResult): {
  cosmographIndex: Int32Array;
  labels: string[];
  length: number;
} {
  const igraphCount = graph.IgraphInput.nodes;
  const cosmographIndex =
    graph.cosmographIndex ??
    Int32Array.from({ length: igraphCount }, (_, index) => index);
  const labels =
    graph.labels ??
    Array.from({ length: igraphCount }, (_, index) => {
      const kuzuId = graph.IgraphToKuzuMap.get(index);
      const node = kuzuId ? graph.nodesMap.get(kuzuId) : undefined;
      return node ? displayLabelForNode(node) : String(index);
    });
  let length = igraphCount;
  for (let i = 0; i < cosmographIndex.length; i++) {
    if (cosmographIndex[i] + 1 > length) length = cosmographIndex[i] + 1;
  }
  return { cosmographIndex, labels, length };
}

function topScoreRows(
  scores: ArrayLike<number>,
  labels: string[],
  valueKey: "centrality" | "value",
  cap: number
): {
  items: ScoreTableItem[];
  shownCount: number;
  totalCount: number;
  truncated: boolean;
} {
  const totalCount = scores.length;
  const indices = selectTopKIndices(
    totalCount,
    Math.min(cap, totalCount),
    (index) => scores[index]
  );
  const items = indices.map((index) => {
    const item: ScoreTableItem = { node: labels[index] ?? String(index) };
    item[valueKey] = scores[index];
    return item;
  });
  return {
    items,
    shownCount: items.length,
    totalCount,
    truncated: totalCount > items.length,
  };
}

function scoresFromObjectList(
  entries: unknown,
  igraphCount: number
): Float64Array | null {
  if (!Array.isArray(entries)) return null;
  const scores = new Float64Array(igraphCount);
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const node = entry.node;
    const raw = entry.centrality ?? entry.value;
    const index = typeof node === "number" ? node : Number(node);
    const score = typeof raw === "number" ? raw : Number(raw);
    if (Number.isInteger(index) && index >= 0 && index < igraphCount) {
      scores[index] = score;
    }
  }
  return scores;
}

function copyScalars(
  data: Record<string, unknown> | undefined,
  skip: Set<string>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!data) return out;
  for (const key of Object.keys(data)) {
    if (skip.has(key)) continue;
    out[key] = data[key];
  }
  return out;
}

/**
 * PageRank-style results: full scores stay in a Cosmograph-aligned Float64Array.
 * The output table is Top-K only. SIZE_SCALAR fills `nodeSize`; shade fills `nodeColor`.
 * Object color maps from older WASM builds are adapted once and then dropped.
 */
export function parseScoreResult(
  graph: KuzuToIgraphParseResult,
  wasm: WasmRecord,
  options: {
    listKey: "centralities" | "coefficients";
    valueKey: "centrality" | "value";
    visual: "size" | "shade";
  }
): {
  mode: number;
  colorMap: ColorMap;
  nodeSize?: Float32Array;
  nodeColor?: Float32Array;
  data: Record<string, unknown>;
} {
  const { cosmographIndex, labels, length } = alignment(graph);
  const igraphCount = graph.IgraphInput.nodes;
  const data = isRecord(wasm.data) ? wasm.data : {};

  let igraphScores = wasm.scores;
  if (!(igraphScores instanceof Float64Array)) {
    igraphScores =
      scoresFromObjectList(data[options.listKey], igraphCount) ??
      new Float64Array(igraphCount);
  }

  const table = topScoreRows(
    igraphScores,
    labels,
    options.valueKey,
    OUTPUT_TABLE_CAP
  );
  const alignedScores = scatterFloat64(igraphScores, cosmographIndex, length);

  const resultData: Record<string, unknown> = {
    ...copyScalars(
      data,
      new Set([
        "algorithm",
        options.listKey,
        "centralities",
        "coefficients",
        "scores",
      ])
    ),
    algorithm: typeof data.algorithm === "string" ? data.algorithm : "",
    [options.listKey]: table.items,
    scores: alignedScores,
    shownCount: table.shownCount,
    totalCount: table.totalCount,
    truncated: table.truncated,
  };

  if (options.visual === "size") {
    const igraphSizes =
      wasm.sizes instanceof Float32Array
        ? wasm.sizes
        : sizesFromMap(wasm.sizeMap, igraphScores, igraphCount);
    return {
      mode: wasm.mode ?? 4,
      colorMap: {},
      nodeSize: scatterFloat32(igraphSizes, cosmographIndex, length),
      data: resultData,
    };
  }

  const igraphColors =
    wasm.nodeColor instanceof Float32Array
      ? wasm.nodeColor
      : shadeFromMap(wasm.colorMap, igraphScores, igraphCount);
  return {
    mode: wasm.mode ?? 2,
    colorMap: {},
    nodeColor: scatterFloat32(igraphColors, cosmographIndex, length),
    data: resultData,
  };
}

function sizesFromMap(
  sizeMap: SizeMap | undefined,
  scores: Float64Array,
  igraphCount: number
): Float32Array {
  const sizes = new Float32Array(igraphCount);
  if (sizeMap) {
    for (const key of Object.keys(sizeMap)) {
      const index = Number(key);
      if (Number.isInteger(index) && index >= 0 && index < igraphCount) {
        sizes[index] = sizeMap[key];
      }
    }
    return sizes;
  }
  let max = 0;
  for (let i = 0; i < scores.length; i++) {
    if (Number.isFinite(scores[i]) && scores[i] > max) max = scores[i];
  }
  const minScale = 5;
  const maxScale = 30;
  for (let i = 0; i < igraphCount; i++) {
    const value = Number.isFinite(scores[i]) ? scores[i] : 0;
    sizes[i] =
      max === 0 ? minScale : minScale + (maxScale - minScale) * (value / max);
  }
  return sizes;
}

function shadeFromMap(
  colorMap: ColorMap | undefined,
  scores: Float64Array,
  igraphCount: number
): Float32Array {
  const colors = new Float32Array(igraphCount);
  if (colorMap) {
    for (const key of Object.keys(colorMap)) {
      if (key.includes("-")) continue;
      const index = Number(key);
      if (Number.isInteger(index) && index >= 0 && index < igraphCount) {
        const value = colorMap[key];
        colors[index] = Number.isFinite(value) ? value : Number.NaN;
      }
    }
    return colors;
  }
  let max = 0;
  for (let i = 0; i < scores.length; i++) {
    if (Number.isFinite(scores[i]) && scores[i] > max) max = scores[i];
  }
  for (let i = 0; i < igraphCount; i++) {
    const value = scores[i];
    colors[i] = !Number.isFinite(value) || max === 0 ? Number.NaN : value / max;
  }
  return colors;
}

function membershipFromColorMap(
  colorMap: ColorMap | undefined,
  igraphCount: number
): Int32Array {
  const membership = new Int32Array(igraphCount);
  if (!colorMap) return membership;
  for (const key of Object.keys(colorMap)) {
    if (key.includes("-")) continue;
    const index = Number(key);
    if (Number.isInteger(index) && index >= 0 && index < igraphCount) {
      membership[index] = colorMap[key];
    }
  }
  return membership;
}

function groupsFromIgraphMembership(
  membership: ArrayLike<number>,
  labels: string[],
  cap: number
): {
  groups: CommunityGroup[];
  shownMembers: number;
  totalMembers: number;
  truncated: boolean;
} {
  const buckets = new Map<number, { size: number; members: string[] }>();
  const order: number[] = [];
  let shownMembers = 0;
  let truncated = false;
  const n = membership.length;
  for (let i = 0; i < n; i++) {
    const id = membership[i];
    let bucket = buckets.get(id);
    if (!bucket) {
      bucket = { size: 0, members: [] };
      buckets.set(id, bucket);
      order.push(id);
    }
    bucket.size++;
    if (bucket.members.length < cap) {
      bucket.members.push(labels[i] ?? String(i));
      shownMembers++;
    } else {
      truncated = true;
    }
  }
  order.sort((a, b) => a - b);
  const groups: CommunityGroup[] = order.map((id) => {
    const bucket = buckets.get(id)!;
    return {
      id,
      size: bucket.size,
      members: bucket.members,
      truncated: bucket.size > bucket.members.length,
    };
  });
  return {
    groups,
    shownMembers,
    totalMembers: n,
    truncated,
  };
}

/**
 * Louvain-style partitions. Full membership is a Cosmograph-aligned Int32Array
 * used by the canvas and Compare. The output list keeps every community row
 * but only the first `OUTPUT_TABLE_CAP` member labels.
 */
export function parseMembershipResult(
  graph: KuzuToIgraphParseResult,
  wasm: WasmRecord,
  listKey: "communities" | "components"
): {
  mode: number;
  colorMap: ColorMap;
  nodeColor: Float32Array;
  data: Record<string, unknown>;
} {
  const { cosmographIndex, labels, length } = alignment(graph);
  const igraphCount = graph.IgraphInput.nodes;
  const data = isRecord(wasm.data) ? wasm.data : {};
  const igraphMembership =
    wasm.membership instanceof Int32Array
      ? wasm.membership
      : membershipFromColorMap(wasm.colorMap, igraphCount);

  const table = groupsFromIgraphMembership(
    igraphMembership,
    labels,
    OUTPUT_TABLE_CAP
  );
  const aligned = scatterInt32(igraphMembership, cosmographIndex, length);
  const nodeColor = new Float32Array(aligned.length);
  for (let i = 0; i < aligned.length; i++) nodeColor[i] = aligned[i];

  return {
    mode: wasm.mode ?? 5,
    colorMap: {},
    nodeColor,
    data: {
      ...copyScalars(
        data,
        new Set([
          "algorithm",
          listKey,
          "communities",
          "components",
          "membership",
        ])
      ),
      algorithm: typeof data.algorithm === "string" ? data.algorithm : "",
      [listKey]: table.groups,
      membership: aligned,
      shownCount: table.shownMembers,
      totalCount: table.totalMembers,
      truncated: table.truncated,
    },
  };
}
