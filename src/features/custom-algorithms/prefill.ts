/**
 * Prefill values for the algorithm dialog from a custom manifest: resolve
 * node defaults by name against the graph (or the relationship-table slice).
 */
import { tableList } from "./as-algorithm";
import type { CustomManifest } from "./contract";

import {
  resolveNodeByName,
  type NodeLike,
} from "~/features/ai-assist/resolve-node";

export type EdgeTableLike = {
  tableName: string;
  sourceTableName: string;
  targetTableName: string;
};

export type PrefillNodes = {
  values: Record<string, unknown>;
  notes: string[];
  /** Nodes the dialog may pick from when the algorithm is table-scoped. */
  candidates: readonly NodeLike[];
};

/**
 * Resolve node-parameter defaults and notes for a custom algorithm dialog.
 */
export function customAlgorithmPrefill(
  manifest: CustomManifest,
  nodes: readonly NodeLike[],
  edgeTables: readonly EdgeTableLike[] = []
): PrefillNodes {
  const tables = manifest.edgeTables ?? [];
  const nodeTables = new Set(
    edgeTables
      .filter((t) => tables.includes(t.tableName))
      .flatMap((t) => [t.sourceTableName, t.targetTableName])
  );
  const candidates = tables.length
    ? nodes.filter((node) => nodeTables.has(node.tableName))
    : nodes;

  const values: Record<string, unknown> = {};
  const notes: string[] = tables.length
    ? [
        `Runs on the ${tableList(tables)} relationships and the nodes they connect only.`,
      ]
    : [];

  for (const param of manifest.params) {
    if (param.type !== "node") continue;
    const found =
      typeof param.default === "string" || typeof param.default === "number"
        ? resolveNodeByName(String(param.default), candidates)
        : null;
    if (found?.status === "unique") values[param.key] = found.node.id;
    else notes.push(`Choose ${param.label}.`);
  }

  return { values, notes, candidates };
}
