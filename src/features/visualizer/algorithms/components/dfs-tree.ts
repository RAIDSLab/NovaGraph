/**
 * Turns the DFS parent links into rows for a collapsible tree view.
 *
 * Two compressions keep large trees readable:
 *  - a run of nodes that each have exactly one child is one "chain" row,
 *    shown as a path (a -> b -> c), so a deep DFS does not indent forever;
 *  - the leaf children of a node share one "leaves" row, so a hub with
 *    hundreds of leaf neighbours takes one wrapped row instead of hundreds.
 * Under a node, branches come first (in discovery order), then its leaves.
 */

export type DfsTree = {
  labels: string[];
  /** Index of each node's parent, -1 for the root. */
  parent: number[];
  /** Children of each node, in discovery order. */
  children: number[][];
  /** Number of nodes in each node's subtree, itself included. */
  size: number[];
  depth: number[];
  maxDepth: number;
  leafCount: number;
};

export type DfsTreeRow =
  | {
      kind: "chain";
      /** The chain's first node; also the key of its expanded state. */
      id: number;
      nodes: number[];
      level: number;
      /** True when the chain's last node has children to show. */
      expandable: boolean;
    }
  | {
      kind: "leaves";
      /** The parent whose leaf children this row lists. */
      id: number;
      nodes: number[];
      level: number;
    };

/** Expects nodes in discovery order, so every parent precedes its children. */
export function buildDfsTree(labels: string[], parents: number[]): DfsTree {
  const n = labels.length;
  const children: number[][] = Array.from({ length: n }, () => []);
  const depth = new Array<number>(n).fill(0);
  const parent = new Array<number>(n).fill(-1);
  let maxDepth = 0;

  for (let i = 0; i < n; i++) {
    const p = parents[i] ?? -1;
    if (p >= 0 && p < i) {
      parent[i] = p;
      children[p].push(i);
      depth[i] = depth[p] + 1;
      if (depth[i] > maxDepth) maxDepth = depth[i];
    }
  }

  const size = new Array<number>(n).fill(1);
  for (let i = n - 1; i >= 0; i--) {
    if (parent[i] >= 0) size[parent[i]] += size[i];
  }

  let leafCount = 0;
  for (let i = 0; i < n; i++) {
    if (children[i].length === 0 && parent[i] >= 0) leafCount++;
  }

  return { labels, parent, children, size, depth, maxDepth, leafCount };
}

/** Follows single-child links from `start`. */
function chainFrom(tree: DfsTree, start: number): number[] {
  const nodes = [start];
  let current = start;
  while (tree.children[current].length === 1) {
    current = tree.children[current][0];
    nodes.push(current);
  }
  return nodes;
}

/** Rows directly under a chain's last node: branch chains, then one leaves row. */
function childRows(tree: DfsTree, tail: number, level: number): DfsTreeRow[] {
  const rows: DfsTreeRow[] = [];
  const leaves: number[] = [];
  for (const child of tree.children[tail]) {
    if (tree.size[child] === 1) {
      leaves.push(child);
    } else {
      rows.push(chainRow(tree, child, level));
    }
  }
  if (leaves.length > 0) {
    rows.push({ kind: "leaves", id: tail, nodes: leaves, level });
  }
  return rows;
}

function chainRow(tree: DfsTree, start: number, level: number): DfsTreeRow {
  const nodes = chainFrom(tree, start);
  const tail = nodes[nodes.length - 1];
  return {
    kind: "chain",
    id: start,
    nodes,
    level,
    expandable: tree.children[tail].length > 0,
  };
}

/** The rows on screen, given which chains are expanded. */
export function visibleRows(
  tree: DfsTree,
  expanded: ReadonlySet<number>
): DfsTreeRow[] {
  if (tree.labels.length === 0) return [];
  const out: DfsTreeRow[] = [];
  // Explicit stack: a deep DFS tree would overflow recursion.
  const stack: DfsTreeRow[] = [chainRow(tree, 0, 0)];
  while (stack.length > 0) {
    const row = stack.pop()!;
    out.push(row);
    if (row.kind === "chain" && row.expandable && expanded.has(row.id)) {
      const tail = row.nodes[row.nodes.length - 1];
      const rows = childRows(tree, tail, row.level + 1);
      for (let i = rows.length - 1; i >= 0; i--) stack.push(rows[i]);
    }
  }
  return out;
}

/** Chains to open first: the root and its branches. */
export function defaultExpanded(tree: DfsTree): Set<number> {
  const expanded = new Set<number>();
  if (tree.labels.length === 0) return expanded;
  expanded.add(0);
  for (const row of visibleRows(tree, expanded)) {
    if (row.kind === "chain" && row.level === 1) expanded.add(row.id);
  }
  return expanded;
}

/** Every chain start, so every chain is open. */
export function allExpanded(tree: DfsTree): Set<number> {
  const expanded = new Set<number>([0]);
  for (let i = 1; i < tree.labels.length; i++) {
    // A chain starts at a node whose parent does not continue a chain.
    if (tree.children[tree.parent[i]].length !== 1) expanded.add(i);
  }
  return expanded;
}
