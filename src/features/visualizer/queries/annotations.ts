import { classifyQueryValue } from "./parse-query-rows";

import { MODE, type ColorMap, type SizeMap } from "~/igraph/types";

/**
 * Column aliases a Cypher query can return to annotate the graph. Each one
 * applies to the first node column of the same row:
 *
 *   RETURN a, count(r) AS _score   -> shade by value (min-max normalised)
 *   RETURN a, a.pop AS _size       -> node size by value
 *   RETURN a, a.country AS _group  -> one colour per distinct value
 *   RETURN a, 'hub' AS _label      -> text shown next to the node
 *
 * Several aliases can be combined. When a node appears in several rows, the
 * largest _score/_size and the first _group/_label win.
 */
export const ANNOTATION_COLUMNS = {
  score: "_score",
  size: "_size",
  group: "_group",
  label: "_label",
} as const;

const ANNOTATION_COLUMN_SET = new Set<string>(
  Object.values(ANNOTATION_COLUMNS)
);

/** Same range as the centrality algorithms (wasm MIN_SCALE..MAX_SCALE). */
export const ANNOTATION_MIN_SIZE = 5;
export const ANNOTATION_MAX_SIZE = 30;
/** Lowest shade, so the smallest score still reads as "returned". */
export const ANNOTATION_MIN_SHADE = 0.15;
/** Canvas labels beyond this count only add clutter. */
export const MAX_ANNOTATION_LABELS = 200;

export type QueryAnnotations = {
  /** Normalised to [ANNOTATION_MIN_SHADE, 1]. */
  scores: Record<string, number>;
  /** Raw `_score` minimum and maximum, for the legend. */
  scoreRange: [number, number] | null;
  /** Scaled to [ANNOTATION_MIN_SIZE, ANNOTATION_MAX_SIZE]. */
  sizes: Record<string, number>;
  /** Group index per node, in order of first appearance. */
  groups: Record<string, number>;
  groupNames: string[];
  labels: Record<string, string>;
};

/** Kùzu returns INT64 (and some other) values as boxed objects. */
function unbox(value: unknown): unknown {
  if (
    value instanceof Number ||
    value instanceof String ||
    value instanceof Boolean
  ) {
    return value.valueOf();
  }
  return value;
}

function toNumber(boxed: unknown): number | null {
  const value = unbox(boxed);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function toText(boxed: unknown): string | null {
  const value = unbox(boxed);
  if (value === null || value === undefined) return null;
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    const text = String(value).trim();
    return text === "" ? null : text;
  }
  return null;
}

function rescale(
  raw: Map<string, number>,
  low: number,
  high: number
): Record<string, number> {
  const out: Record<string, number> = {};
  if (raw.size === 0) return out;
  let min = Infinity;
  let max = -Infinity;
  for (const value of raw.values()) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const span = max - min;
  for (const [id, value] of raw) {
    out[id] = span > 0 ? low + ((high - low) * (value - min)) / span : high;
  }
  return out;
}

function keepMax(map: Map<string, number>, id: string, value: number) {
  const prev = map.get(id);
  if (prev === undefined || value > prev) map.set(id, value);
}

/**
 * Reads the annotation columns of a query's rows. Returns null when the query
 * returned none of them, so plain queries keep the default highlight.
 */
export function extractQueryAnnotations(
  objects: readonly unknown[]
): QueryAnnotations | null {
  const rawScores = new Map<string, number>();
  const rawSizes = new Map<string, number>();
  const groups: Record<string, number> = {};
  const groupIndex = new Map<string, number>();
  const labels: Record<string, string> = {};
  let labelCount = 0;
  let sawColumn = false;

  for (const object of objects) {
    if (typeof object !== "object" || object === null) continue;
    const row = object as Record<string, unknown>;
    const keys = Object.keys(row);
    if (!keys.some((key) => ANNOTATION_COLUMN_SET.has(key))) continue;
    sawColumn = true;

    let nodeId: string | null = null;
    for (const key of keys) {
      if (ANNOTATION_COLUMN_SET.has(key)) continue;
      const cell = classifyQueryValue(row[key]);
      if (cell.kind === "node") {
        nodeId = cell.kuzuId;
        break;
      }
    }
    if (nodeId == null) continue;

    const score = toNumber(row[ANNOTATION_COLUMNS.score]);
    if (score != null) keepMax(rawScores, nodeId, score);

    const size = toNumber(row[ANNOTATION_COLUMNS.size]);
    if (size != null) keepMax(rawSizes, nodeId, size);

    const group = toText(row[ANNOTATION_COLUMNS.group]);
    if (group != null && !(nodeId in groups)) {
      let index = groupIndex.get(group);
      if (index === undefined) {
        index = groupIndex.size;
        groupIndex.set(group, index);
      }
      groups[nodeId] = index;
    }

    const label = toText(row[ANNOTATION_COLUMNS.label]);
    if (
      label != null &&
      !(nodeId in labels) &&
      labelCount < MAX_ANNOTATION_LABELS
    ) {
      labels[nodeId] = label;
      labelCount++;
    }
  }

  if (!sawColumn) return null;

  let scoreRange: [number, number] | null = null;
  for (const value of rawScores.values()) {
    scoreRange = scoreRange
      ? [Math.min(scoreRange[0], value), Math.max(scoreRange[1], value)]
      : [value, value];
  }

  return {
    scores: rescale(rawScores, ANNOTATION_MIN_SHADE, 1),
    scoreRange,
    sizes: rescale(rawSizes, ANNOTATION_MIN_SIZE, ANNOTATION_MAX_SIZE),
    groups,
    groupNames: [...groupIndex.keys()],
    labels,
  };
}

const isEdgeKey = (key: string) => key.includes("-");

/**
 * Applies annotations over the default query highlight. Edges returned by the
 * query keep their highlight; node colours follow _group, else _score.
 */
export function applyQueryAnnotations(
  baseColorMap: ColorMap,
  annotations: QueryAnnotations
): { colorMap: ColorMap; sizeMap: SizeMap; mode: number } {
  const hasGroups = Object.keys(annotations.groups).length > 0;
  const colorMap: ColorMap = {};

  if (hasGroups) {
    // Rainbow reads values as group ids, so drop the 0.8 node highlight.
    for (const key in baseColorMap) {
      if (isEdgeKey(key)) colorMap[key] = baseColorMap[key];
    }
    Object.assign(colorMap, annotations.groups);
  } else {
    Object.assign(colorMap, baseColorMap, annotations.scores);
  }

  return {
    colorMap,
    sizeMap: { ...annotations.sizes },
    mode: hasGroups ? MODE.RAINBOW : MODE.COLOR_SHADE_DEFAULT,
  };
}
