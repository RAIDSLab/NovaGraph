/**
 * One rule for edge endpoints, shared by import (raw file values) and the
 * edge editor (nodes read back from Kùzu):
 *
 * - A relationship table holds at most one edge per endpoint pair: an
 *   ordered pair on a directed graph, an unordered pair on an undirected one.
 *   Import keeps the first edge of a pair; creating a second one is refused.
 * - An undirected edge is stored once, from the endpoint whose primary key
 *   text sorts first (same table), or from the table whose name sorts first
 *   (across tables). Edits do not rely on this order: they look the edge up
 *   in both directions.
 */

import {
  csvFieldValue,
  splitCsvFields,
  splitCsvRecords,
} from "~/lib/csv-fields";
import type { GraphEdgeRecord } from "~/lib/parseGraphRecords";

const INTEGER_KEY_TYPE = /^(U?INT(8|16|32|64|128)?|SERIAL)$/i;

/**
 * A primary key as text, the way `String(node._primaryKeyValue)` shows it
 * once Kùzu has read it: integer keys lose leading zeros, signs and spaces.
 */
export function primaryKeyText(
  value: unknown,
  primaryKeyType?: string
): string {
  const text = String(value);
  if (primaryKeyType && INTEGER_KEY_TYPE.test(primaryKeyType)) {
    const trimmed = text.trim();
    if (trimmed !== "") {
      try {
        return BigInt(trimmed).toString();
      } catch {
        // Not an integer; Kùzu refuses the row, so the text does not matter.
      }
    }
  }
  return text;
}

/** True when an undirected edge between keys `a` and `b` is stored as a → b. */
export function storedFromFirst(a: string, b: string): boolean {
  return a <= b;
}

/** Identity of an edge under the one-edge-per-pair rule. */
export function endpointPairKey(
  source: string,
  target: string,
  directed: boolean
): string {
  const pair =
    directed || storedFromFirst(source, target)
      ? [source, target]
      : [target, source];
  return JSON.stringify(pair);
}

/**
 * Order and deduplicate the rows of an edges CSV whose header names the
 * endpoint columns `source` and `target`. Endpoints are compared by the
 * value Kùzu will read (quotes removed, integers normalised), not the raw
 * field text. Rows Kùzu has to reject (too few fields) pass through so that
 * `COPY` reports them.
 */
export function prepareCsvEdges(
  edgesText: string,
  primaryKeyType: string,
  directed: boolean
): { text: string; skipped: number } {
  const [header = "", ...rows] = splitCsvRecords(edgesText.trim());
  const columns = splitCsvFields(header).map((column) => column.trim());
  const sourceIdx = columns.indexOf("source");
  const targetIdx = columns.indexOf("target");
  if (sourceIdx === -1 || targetIdx === -1) {
    throw new Error(
      "[CSV Import] Edges CSV header must contain 'source' and 'target' columns"
    );
  }

  const seen = new Set<string>();
  const kept = [header];
  let skipped = 0;
  for (const row of rows) {
    if (row.trim() === "") continue;
    const fields = splitCsvFields(row);
    if (fields.length <= Math.max(sourceIdx, targetIdx)) {
      kept.push(row);
      continue;
    }
    const source = primaryKeyText(
      csvFieldValue(fields[sourceIdx]),
      primaryKeyType
    );
    const target = primaryKeyText(
      csvFieldValue(fields[targetIdx]),
      primaryKeyType
    );
    const key = endpointPairKey(source, target, directed);
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    if (!directed && !storedFromFirst(source, target)) {
      [fields[sourceIdx], fields[targetIdx]] = [
        fields[targetIdx],
        fields[sourceIdx],
      ];
    }
    kept.push(fields.join(","));
  }
  return { text: kept.join("\n"), skipped };
}

/**
 * The same for edge records (JSON, GraphML, GEXF). Endpoint values keep
 * their original type; only their order changes. Records without both
 * endpoints pass through so that `COPY` reports them.
 */
export function prepareRecordEdges(
  edges: GraphEdgeRecord[],
  primaryKeyType: string,
  directed: boolean
): { edges: GraphEdgeRecord[]; skipped: number } {
  const seen = new Set<string>();
  const kept: GraphEdgeRecord[] = [];
  let skipped = 0;
  for (const edge of edges) {
    if (
      typeof edge !== "object" ||
      edge === null ||
      edge.from == null ||
      edge.to == null
    ) {
      kept.push(edge);
      continue;
    }
    const source = primaryKeyText(edge.from, primaryKeyType);
    const target = primaryKeyText(edge.to, primaryKeyType);
    const key = endpointPairKey(source, target, directed);
    if (seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    kept.push(
      !directed && !storedFromFirst(source, target)
        ? { ...edge, from: edge.to, to: edge.from }
        : edge
    );
  }
  return { edges: kept, skipped };
}
