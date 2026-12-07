/* eslint-disable no-console */
import type { GraphNode } from "~/features/visualizer/types";

import { createWarnBatch } from "./warn-once";

/**
 * Creates a function that maps Igraph IDs back to Kuzu IDs/Labels.
 *
 * @param IgraphToKuzu - Map from Igraph IDs to Kuzu IDs
 * @param nodesMap - Map from Kuzu ID to Kuzu nodes
 * @param enableWarning - Whether to log a warning when a mapping is missing (default: true)
 * @returns A function that maps an Igraph ID to a Kuzu ID
 */
export function createMapIdBack(
  IgraphToKuzu: Map<number, string>,
  nodesMap: Map<string, GraphNode>,
  enableWarning: boolean = true
): {
  mapIdBack: (id: string | number) => string;
  mapLabelBack: (id: string | number) => string;
} {
  const missingIds = createWarnBatch();
  const missingNodes = createWarnBatch();
  const mapIdBack = (id: string | number): string => {
    const num = typeof id === "string" ? parseInt(id, 10) : id;
    const mapped = IgraphToKuzu.get(num);
    if (mapped == null) {
      if (enableWarning) {
        missingIds.note(
          `[IgraphTranslator] Missing reverse mapping for id ${id}`
        );
        missingIds.scheduleFinish(
          (total) =>
            `[IgraphTranslator] Missing reverse mapping for ${total} ids`
        );
      }
      return String(id);
    }
    return mapped;
  };
  const mapLabelBack = (id: string | number): string => {
    const mapped = mapIdBack(id);
    const mappedNode = nodesMap.get(mapped);
    if (mappedNode == null) {
      if (enableWarning) {
        missingNodes.note(
          `[IgraphTranslator] Missing node for kuzu id ${mapped}`
        );
        missingNodes.scheduleFinish(
          (total) => `[IgraphTranslator] Missing node for ${total} kuzu ids`
        );
      }
      return String(mapped);
    }
    return `${String(mappedNode._primaryKeyValue)} (${mappedNode.tableName})`;
  };
  return { mapIdBack, mapLabelBack };
}

/**
 * Maps colorMap keys from Igraph IDs back to Kuzu IDs.
 * Handles both node IDs (simple keys) and edge IDs (keys with "-" separator).
 *
 * @param colorMap - The colorMap with Igraph IDs as keys
 * @param mapIdBack - Function to map an Igraph ID back to a Kuzu ID
 * @returns A new colorMap with Kuzu IDs as keys
 */
export function mapColorMapIds(
  colorMap: Record<string, number>,
  mapIdBack: (id: string | number) => string
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(colorMap).map(([k, v]) =>
      k.includes("-")
        ? (() => {
            const [fromId, toId] = k.split("-");
            return [`${mapIdBack(fromId)}-${mapIdBack(toId)}`, v];
          })()
        : [mapIdBack(k), v]
    )
  ) as Record<string, number>;
}

/**
 * For algorithms that always run on the undirected view of the graph
 * (MST, k-core, triangles), igraph may report an edge as "a-b" while the
 * displayed directed graph stores it as b -> a. The renderer only matches
 * forward keys on directed graphs, so add the reverse key as well.
 */
export function symmetrizeEdgeKeys(
  colorMap: Record<string, number>
): Record<string, number> {
  const out: Record<string, number> = { ...colorMap };
  for (const [key, value] of Object.entries(colorMap)) {
    const sep = key.indexOf("-");
    if (sep < 0) continue;
    const reverse = `${key.slice(sep + 1)}-${key.slice(0, sep)}`;
    if (!(reverse in out)) out[reverse] = value;
  }
  return out;
}
