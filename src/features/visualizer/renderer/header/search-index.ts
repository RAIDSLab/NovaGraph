import type { GraphNode } from "../../types";

export function buildSearchLabels(
  nodes: GraphNode[],
  readLabel: (node: GraphNode) => string
): string[] {
  const labels = new Array<string>(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    labels[i] = readLabel(nodes[i]).toLowerCase();
  }
  return labels;
}

export function filterNodesBySearchLabel(
  nodes: GraphNode[],
  labels: string[],
  query: string
): GraphNode[] {
  const needle = query.toLowerCase();
  if (!needle) return nodes;
  const matched: GraphNode[] = [];
  for (let i = 0; i < labels.length; i++) {
    if (labels[i]?.includes(needle)) matched.push(nodes[i]);
  }
  return matched;
}
