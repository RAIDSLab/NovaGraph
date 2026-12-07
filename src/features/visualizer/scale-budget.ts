import { toast } from "sonner";

/** Starting gates, not measured limits. A graph under these still auto-syncs. */
export const IGRAPH_DEFER_NODES = 100_000;
export const IGRAPH_DEFER_EDGES = 200_000;
export const IMPORT_REJECT_NODES = 500_000;
export const IMPORT_REJECT_EDGES = 1_000_000;

export function shouldDeferIgraphSync(
  nodeCount: number,
  edgeCount: number
): boolean {
  return nodeCount > IGRAPH_DEFER_NODES || edgeCount > IGRAPH_DEFER_EDGES;
}

export function exceedsImportBudget(
  nodeCount: number,
  edgeCount: number
): boolean {
  return nodeCount > IMPORT_REJECT_NODES || edgeCount > IMPORT_REJECT_EDGES;
}

export function importBudgetMessage(
  nodeCount: number,
  edgeCount: number
): string {
  return `Import refused: ${nodeCount} nodes and ${edgeCount} edges exceed ${IMPORT_REJECT_NODES} nodes or ${IMPORT_REJECT_EDGES} edges. The canvas was left unchanged.`;
}

export function countTableRows(text: string): number {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  return Math.max(0, lines.length - 1);
}

export function countJsonRecords(text: string): number {
  const parsed = JSON.parse(text) as unknown;
  return Array.isArray(parsed) ? parsed.length : 0;
}

export function refuseImportOverBudget(
  nodeCount: number,
  edgeCount: number
): void {
  if (!exceedsImportBudget(nodeCount, edgeCount)) return;
  const message = importBudgetMessage(nodeCount, edgeCount);
  toast.error(message);
  throw new Error(message);
}
