import { OUTPUT_TABLE_CAP } from "../result-caps";

const TABLE_KEYS = [
  "centralities",
  "coefficients",
  "communities",
  "components",
  "predictedEdges",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scoreOf(item: Record<string, unknown>): number {
  if (typeof item.centrality === "number") return item.centrality;
  if (typeof item.value === "number") return item.value;
  if (typeof item.score === "number") return item.score;
  if (typeof item.probability === "string") {
    const parsed = Number.parseFloat(item.probability.replace("%", ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof item.probability === "number") return item.probability;
  return 0;
}

function truncateList(items: unknown[]): {
  items: unknown[];
  shownCount: number;
  totalCount: number;
  truncated: boolean;
} {
  if (items.length <= OUTPUT_TABLE_CAP) {
    return {
      items,
      shownCount: items.length,
      totalCount: items.length,
      truncated: false,
    };
  }
  const ranked = items
    .map((item, index) => ({
      item,
      index,
      score: isRecord(item) ? scoreOf(item) : 0,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, OUTPUT_TABLE_CAP)
    .map((entry) => entry.item);
  return {
    items: ranked,
    shownCount: ranked.length,
    totalCount: items.length,
    truncated: true,
  };
}

function truncateCommunities(groups: unknown[]): unknown[] {
  return groups.map((group, index) => {
    if (Array.isArray(group)) {
      const members = group.slice(0, OUTPUT_TABLE_CAP);
      return {
        id: index,
        size: group.length,
        members,
        truncated: group.length > members.length,
      };
    }
    if (isRecord(group) && Array.isArray(group.members)) {
      const size =
        typeof group.size === "number" ? group.size : group.members.length;
      const members = group.members.slice(0, OUTPUT_TABLE_CAP);
      return {
        ...group,
        size,
        members,
        truncated: size > members.length,
      };
    }
    return group;
  });
}

/**
 * Export the output table the user can see. Dense buffers stay on the canvas
 * result and are omitted here so a download cannot silently dump the full graph.
 */
export function prepareExportPayload(
  response: Record<string, unknown>
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...response };
  delete payload.nodeColor;
  delete payload.nodeSize;

  if (!isRecord(payload.data)) return payload;
  const data: Record<string, unknown> = { ...payload.data };
  delete data.scores;
  delete data.membership;
  delete data.matrix;

  let shownCount =
    typeof data.shownCount === "number" ? data.shownCount : undefined;
  let totalCount =
    typeof data.totalCount === "number" ? data.totalCount : undefined;
  let truncated = data.truncated === true;

  for (const key of TABLE_KEYS) {
    const value = data[key];
    if (!Array.isArray(value)) continue;
    if (key === "communities" || key === "components") {
      const groups = truncateCommunities(value);
      data[key] = groups;
      const memberTotal = groups.reduce<number>((sum, group) => {
        if (isRecord(group) && typeof group.size === "number")
          return sum + group.size;
        return sum + (Array.isArray(group) ? group.length : 0);
      }, 0);
      const memberShown = groups.reduce<number>((sum, group) => {
        if (isRecord(group) && Array.isArray(group.members))
          return sum + group.members.length;
        return sum + (Array.isArray(group) ? group.length : 0);
      }, 0);
      shownCount = memberShown;
      totalCount = memberTotal;
      truncated = truncated || memberShown < memberTotal;
      continue;
    }
    const capped = truncateList(value);
    data[key] = capped.items;
    shownCount = capped.shownCount;
    totalCount = capped.totalCount;
    truncated = truncated || capped.truncated;
  }

  if (shownCount !== undefined) data.shownCount = shownCount;
  if (totalCount !== undefined) data.totalCount = totalCount;
  data.truncated = truncated;
  payload.data = data;
  return payload;
}
