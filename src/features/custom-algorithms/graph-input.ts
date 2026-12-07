/**
 * The graph as an algorithm sees it: compressed adjacency (CSR) in both
 * directions, built from the same edge list igraph receives, so node index
 * i here is igraph vertex i. Those ids follow first appearance in the edge
 * list, not the store's node order: map results back through the parse
 * result's `cosmographIndex` (igraph vertex → store index), as igraph's own
 * dense results are. Each neighbour list is in increasing node order.
 */
import type { IgraphInput } from "~/igraph/types";

export type CsrGraph = {
  nodeCount: number;
  /** Edges as stored; an undirected edge counts once. */
  edgeCount: number;
  directed: boolean;
  outOffsets: Int32Array;
  outTargets: Int32Array;
  outWeights: Float64Array;
  /** Empty on an undirected graph: there, out- and in-edges are the same. */
  inOffsets: Int32Array;
  inTargets: Int32Array;
  inWeights: Float64Array;
};

/**
 * Adjacency lists with each node's list in increasing target order (equal
 * targets, parallel edges, in edge-list order). Ordered lists make "the
 * smaller node first" and "the list's order" the same thing, so two correct
 * versions of an algorithm visit neighbours alike.
 */
function csr(
  n: number,
  from: Int32Array,
  to: Int32Array,
  weights: ArrayLike<number> | undefined,
  both: boolean
) {
  const m = from.length;
  const total = both ? 2 * m : m;
  // Every list entry as (source, target, weight), an undirected edge twice.
  const entrySource = new Int32Array(total);
  const entryTarget = new Int32Array(total);
  const entryWeight = new Float64Array(total);
  for (let e = 0, k = 0; e < m; e++) {
    const w = weights ? weights[e] : 1;
    entrySource[k] = from[e];
    entryTarget[k] = to[e];
    entryWeight[k++] = w;
    if (both) {
      entrySource[k] = to[e];
      entryTarget[k] = from[e];
      entryWeight[k++] = w;
    }
  }
  // Stable counting sort by target, then a stable fill by source: each
  // source's entries arrive in target order.
  const byTarget = new Int32Array(n + 1);
  for (let k = 0; k < total; k++) byTarget[entryTarget[k] + 1]++;
  for (let v = 0; v < n; v++) byTarget[v + 1] += byTarget[v];
  const order = new Int32Array(total);
  for (let k = 0; k < total; k++) order[byTarget[entryTarget[k]]++] = k;

  const offsets = new Int32Array(n + 1);
  for (let k = 0; k < total; k++) offsets[entrySource[k] + 1]++;
  for (let v = 0; v < n; v++) offsets[v + 1] += offsets[v];
  const next = offsets.slice(0, n);
  const targets = new Int32Array(total);
  const out = new Float64Array(total);
  for (let i = 0; i < total; i++) {
    const k = order[i];
    const at = next[entrySource[k]]++;
    targets[at] = entryTarget[k];
    out[at] = entryWeight[k];
  }
  return { offsets, targets, weights: out };
}

export function buildCsrGraph(input: IgraphInput): CsrGraph {
  const n = input.nodes;
  for (const list of [input.src, input.dst]) {
    for (const v of list) {
      if (v < 0 || v >= n)
        throw new Error(`Edge endpoint ${v} is outside 0..${n - 1}`);
    }
  }
  const outgoing = csr(n, input.src, input.dst, input.weight, !input.directed);
  const incoming = input.directed
    ? csr(n, input.dst, input.src, input.weight, false)
    : {
        offsets: new Int32Array(n + 1),
        targets: new Int32Array(0),
        weights: new Float64Array(0),
      };
  return {
    nodeCount: n,
    edgeCount: input.src.length,
    directed: input.directed,
    outOffsets: outgoing.offsets,
    outTargets: outgoing.targets,
    outWeights: outgoing.weights,
    inOffsets: incoming.offsets,
    inTargets: incoming.targets,
    inWeights: incoming.weights,
  };
}
