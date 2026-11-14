/**
 * Runs the real compiled igraph WASM (src/graph.wasm) through the TS wrappers
 * and checks results that previously came out wrong in the UI.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import createModule from "../../src/graph.js";
import type { GraphEdge, GraphNode } from "../../src/features/visualizer/types";
import type { GraphModule, KuzuToIgraphParseResult } from "../../src/igraph/types";
import { parseKuzuToIgraphInput } from "../../src/igraph/utils/parseKuzuToIgraphInput";
import { igraphDijkstraAToB } from "../../src/igraph/algorithms/PathFinding/IgraphDijkstraAtoB";
import { igraphDijkstraAToAll } from "../../src/igraph/algorithms/PathFinding/IgraphDijkstraAtoAll";
import { igraphBellmanFordAToB } from "../../src/igraph/algorithms/PathFinding/IgraphBellmanFordAtoB";
import { igraphYen } from "../../src/igraph/algorithms/PathFinding/IgraphYen";
import { igraphMST } from "../../src/igraph/algorithms/PathFinding/IgraphMST";
import { igraphDFS } from "../../src/igraph/algorithms/PathFinding/IgraphDFS";
import { igraphEigenvectorCentrality } from "../../src/igraph/algorithms/Centrality/IgraphEigenvectorCentrality";
import { igraphDegreeCentrality } from "../../src/igraph/algorithms/Centrality/IgraphDegreeCentrality";
import { igraphLeiden } from "../../src/igraph/algorithms/Community/IgraphLeiden";
import { igraphLouvain } from "../../src/igraph/algorithms/Community/IgraphLouvain";
import { igraphFastGreedy } from "../../src/igraph/algorithms/Community/IgraphFastGreedy";
import { igraphKCore } from "../../src/igraph/algorithms/Community/IgraphKCore";
import { igraphLocalClusteringCoefficient } from "../../src/igraph/algorithms/Community/IgraphLocalClusteringCoefficient";
import { igraphEulerianCircuit } from "../../src/igraph/algorithms/Misc/IgraphEulerianCircuit";
import { igraphEulerianPath } from "../../src/igraph/algorithms/Misc/IgraphEulerianPath";
import { igraphJaccardSimilarity } from "../../src/igraph/algorithms/Misc/IgraphJaccardSimilarity";

let mod: GraphModule;

beforeAll(async () => {
  const wasmBinary = readFileSync(resolve(__dirname, "../../src/graph.wasm"));
  mod = (await createModule({ wasmBinary } as never)) as GraphModule;
});

const node = (i: number): GraphNode => ({
  id: `0_${i}`,
  _primaryKey: "id",
  _primaryKeyValue: `n${i}`,
  tableName: "N",
});

/** Builds the igraph graph exactly like the worker does and returns the parse result. */
const load = (
  n: number,
  edges: [number, number, number?][],
  directed: boolean
): KuzuToIgraphParseResult => {
  const nodes = Array.from({ length: n }, (_, i) => node(i));
  const graphEdges: GraphEdge[] = edges.map(([s, t, w]) => ({
    source: `0_${s}`,
    target: `0_${t}`,
    tableName: "E",
    attributes: w === undefined ? undefined : { weight: w },
  }));
  const parsed = parseKuzuToIgraphInput(nodes, graphEdges, directed);
  const input = parsed.IgraphInput;
  try {
    mod.cleanupGraph();
  } catch {
    // first graph: nothing to clean up
  }
  mod.create_graph_from_kuzu_to_igraph(
    input.nodes,
    input.src,
    input.dst,
    input.directed,
    input.weight
  );
  return parsed;
};

const label = (i: number) => `n${i} (N)`;

// Zachary karate club (34 nodes, 78 edges).
const KARATE: [number, number][] = [
  [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [0, 8], [0, 10], [0, 11],
  [0, 12], [0, 13], [0, 17], [0, 19], [0, 21], [0, 31], [1, 2], [1, 3], [1, 7],
  [1, 13], [1, 17], [1, 19], [1, 21], [1, 30], [2, 3], [2, 7], [2, 8], [2, 9],
  [2, 13], [2, 27], [2, 28], [2, 32], [3, 7], [3, 12], [3, 13], [4, 6], [4, 10],
  [5, 6], [5, 10], [5, 16], [6, 16], [8, 30], [8, 32], [8, 33], [9, 33], [13, 33],
  [14, 32], [14, 33], [15, 32], [15, 33], [18, 32], [18, 33], [19, 33], [20, 32],
  [20, 33], [22, 32], [22, 33], [23, 25], [23, 27], [23, 29], [23, 32], [23, 33],
  [24, 25], [24, 27], [24, 31], [25, 31], [26, 29], [26, 33], [27, 33], [28, 31],
  [28, 33], [29, 32], [29, 33], [30, 32], [30, 33], [31, 32], [31, 33], [32, 33],
];

describe("weighted shortest paths keep fractional weights", () => {
  const edges: [number, number, number][] = [
    [0, 1, 1.5],
    [1, 2, 2.25],
    [2, 3, 1.2],
    [0, 3, 10],
  ];

  it("Dijkstra / Bellman-Ford A→B total weight", async () => {
    const g = load(4, edges, false);
    const d = (await igraphDijkstraAToB(mod, g, "0_0", "0_3")).result;
    expect(d.data.totalWeight).toBeCloseTo(4.95);
    const bf = (await igraphBellmanFordAToB(mod, g, "0_0", "0_3")).result;
    expect(bf.data.totalWeight).toBeCloseTo(4.95);
  });

  it("Dijkstra A→All path weights", async () => {
    const g = load(4, edges, false);
    const r = (await igraphDijkstraAToAll(mod, g, "0_0")).result;
    const byTarget = Object.fromEntries(r.data.paths.map((p) => [p.target, p.weight]));
    expect(byTarget[label(2)]).toBeCloseTo(3.75);
    expect(byTarget[label(3)]).toBeCloseTo(4.95);
  });

  it("Yen path weights", async () => {
    const g = load(4, edges, false);
    const r = (await igraphYen(mod, g, "0_0", "0_3", 2)).result;
    expect(r.data.paths.map((p) => p.weight)).toEqual([
      expect.closeTo(4.95),
      expect.closeTo(10),
    ]);
  });

  it("MST total weight", async () => {
    const g = load(4, edges, false);
    const r = (await igraphMST(mod, g)).result;
    expect(r.data.totalWeight).toBeCloseTo(4.95);
  });

  it("unweighted Dijkstra A→B leaves step weights undefined (UI counts hops)", async () => {
    const g = load(3, [[0, 1], [1, 2]], false);
    const r = (await igraphDijkstraAToB(mod, g, "0_0", "0_2")).result;
    expect(r.data.path.map((s) => s.weight)).toEqual([undefined, undefined]);
  });
});

describe("traversal", () => {
  it("DFS lists only reachable nodes (no -1 padding)", async () => {
    const g = load(4, [[0, 1], [1, 2]], true); // node 3 unreachable
    const r = (await igraphDFS(mod, g, "0_0")).result;
    const listed = r.data.subtrees.flatMap((s) => s.tree);
    expect(r.data.nodesFound).toBe(3);
    expect(listed.sort()).toEqual([label(0), label(1), label(2)]);
    expect(Object.keys(r.colorMap).some((k) => k.startsWith("-"))).toBe(false);
  });
});

describe("centrality", () => {
  it("does not abort the module on an empty graph", () => {
    // igraph_vector_max() on an empty vector is a fatal abort, not an exception.
    load(0, [], true);
    const m = mod as unknown as Record<string, (...args: unknown[]) => unknown>;
    for (const call of [
      () => m.pagerank(0.85),
      () => m.degree_centrality(),
      () => m.betweenness_centrality(),
      () => m.closeness_centrality(),
      () => m.harmonic_centrality(),
      () => m.strength_centrality(),
      () => m.eigenvector_centrality(),
    ]) {
      expect(call).not.toThrow();
    }
    load(0, [], false);
    expect(() => m.k_core(1)).not.toThrow();
    // The module is still usable afterwards.
    const g = load(3, [[0, 1], [2, 1]], true);
    expect(g.IgraphInput.nodes).toBe(3);
    expect(() => m.degree_centrality()).not.toThrow();
  });

  it("eigenvector centrality runs (no ARPACK trap) and matches a star graph", async () => {
    const g = load(4, [[0, 1], [0, 2], [0, 3]], false);
    const r = (await igraphEigenvectorCentrality(mod, g)).result;
    const c = Object.fromEntries(r.data.centralities.map((x) => [x.node, x.centrality]));
    expect(c[label(0)]).toBeCloseTo(1);
    expect(c[label(1)]).toBeCloseTo(1 / Math.sqrt(3), 3);
    expect(r.data.eigenvalue).toBeCloseTo(Math.sqrt(3), 2);
  });

  it("eigenvector centrality on a DAG: sinks = 1", async () => {
    const g = load(3, [[0, 1], [1, 2]], true);
    const r = (await igraphEigenvectorCentrality(mod, g)).result;
    // The table is Top-K by score; per-node order lives in the dense scores.
    expect(Array.from(r.data.scores ?? [])).toEqual([0, 0, 1]);
  });

  it("degree centrality uses total degree on directed graphs", async () => {
    const g = load(3, [[0, 1], [2, 1]], true);
    const r = (await igraphDegreeCentrality(mod, g)).result;
    // The table is Top-K by score; per-node order lives in the dense scores.
    expect(Array.from(r.data.scores ?? [])).toEqual([1, 2, 1]);
  });
});

describe("community detection", () => {
  it("Leiden optimises modularity (not CPM singletons) and reports standard modularity", async () => {
    const g = load(34, KARATE, false);
    const r = (await igraphLeiden(mod, g, 1)).result;
    const communities = r.data.communities.filter(Boolean);
    expect(communities.length).toBeGreaterThan(1);
    expect(communities.length).toBeLessThan(10);
    expect(r.data.modularity).toBeGreaterThan(0.38);
    expect(r.data.modularity).toBeLessThanOrEqual(0.42);
  });

  it("Louvain reports standard modularity even at another resolution", async () => {
    const g = load(34, KARATE, false);
    const r = (await igraphLouvain(mod, g, 0.5)).result;
    // max modularity of the karate graph is ~0.4198
    expect(r.data.modularity).toBeLessThanOrEqual(0.42);
  });

  it("Fast greedy accepts parallel edges (directed reciprocal edges viewed as undirected)", async () => {
    const g = load(6, [[0, 1], [1, 0], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [2, 3]], false);
    const r = (await igraphFastGreedy(mod, g)).result;
    expect(r.data.communities.length).toBe(2);
    expect(r.data.modularity).toBeGreaterThan(0.3);
  });

  it("k-core returns a dense list of core members", async () => {
    // triangle 1-2-3 plus pendant 0 and isolated 4
    const g = load(5, [[0, 1], [1, 2], [2, 3], [3, 1]], false);
    const r = (await igraphKCore(mod, g, 2)).result;
    expect(r.data.cores).toEqual([label(1), label(2), label(3)]);
    expect(r.data.cores.length).toBe(3);
  });

  it("clustering: global = transitivity, average = mean of local values", async () => {
    // triangle 0-1-2 with pendant 3 on node 2
    const g = load(4, [[0, 1], [1, 2], [2, 0], [2, 3]], false);
    const r = (await igraphLocalClusteringCoefficient(mod, g)).result;
    expect(r.data.global_coefficient).toBeCloseTo(0.6, 4); // 3*1 / 5 triples
    expect(r.data.average_coefficient).toBeCloseTo((1 + 1 + 1 / 3 + 0) / 4, 4);
  });
});

describe("Eulerian", () => {
  it("circuit on an edgeless graph returns an empty result instead of crashing", async () => {
    const g = load(3, [], false);
    const r = (await igraphEulerianCircuit(mod, g)).result;
    expect(r.data.path).toEqual([]);
    expect(r.data.message).toMatch(/no edges/i);
  });

  it("path-but-no-circuit message reaches the UI", async () => {
    const g = load(3, [[0, 1], [1, 2]], false);
    const r = (await igraphEulerianCircuit(mod, g)).result;
    expect(r.data.hasCircuit).toBe(false);
    expect(r.data.message).toMatch(/Eulerian path/);
  });

  it("steps carry edge weights", async () => {
    const g = load(3, [[0, 1, 1.5], [1, 2, 2]], false);
    const r = (await igraphEulerianPath(mod, g)).result;
    expect(r.data.hasPath).toBe(true);
    expect(r.data.path.map((s) => s.weight)).toEqual([1.5, 2]);
  });
});

describe("Jaccard similarity", () => {
  it("picks the true max pair even when values tie after rounding to 2 dp", async () => {
    // Pair (0,1): share hub 4, 6 private leaves each -> J = 1/13 ≈ 0.0769
    // Pair (2,3): share hub 5, 6 and 5 private leaves -> J = 1/12 ≈ 0.0833
    // Both round to 0.08; (0,1) is visited first.
    const edges: [number, number][] = [
      [0, 4], [1, 4], [2, 5], [3, 5],
    ];
    let leaf = 6;
    for (const [v, count] of [[0, 6], [1, 6], [2, 6], [3, 5]]) {
      for (let i = 0; i < count; i++) edges.push([v, leaf++]);
    }
    const g = load(leaf, edges, false);
    const r = (
      await igraphJaccardSimilarity(mod, g, ["0_0", "0_1", "0_2", "0_3"])
    ).result;
    const pair = [r.data.maxSimilarity.node1, r.data.maxSimilarity.node2].sort();
    expect(pair).toEqual([label(2), label(3)]);
    expect(r.data.maxSimilarity.similarity).toBeCloseTo(1 / 12, 10);
    expect(r.data.similarityMatrix[0][1]).toBeCloseTo(1 / 13, 10);
  });
});

describe("A→B reachability", () => {
  it.each([
    ["Dijkstra", igraphDijkstraAToB],
    ["Bellman-Ford", igraphBellmanFordAToB],
  ] as const)("%s: source === target is reachable with zero steps", async (_, run) => {
    const g = load(3, [[0, 1, 2.5], [1, 2, 1]], false);
    const r = (await run(mod, g, "0_1", "0_1")).result;
    expect(r.data.reachable).toBe(true);
    expect(r.data.path).toEqual([]);
    expect(r.data.totalWeight).toBe(0);
  });

  it.each([
    ["Dijkstra", igraphDijkstraAToB],
    ["Bellman-Ford", igraphBellmanFordAToB],
  ] as const)("%s: unreachable target has no total weight", async (_, run) => {
    const g = load(3, [[0, 1, 2.5]], false); // node 2 isolated
    const r = (await run(mod, g, "0_0", "0_2")).result;
    expect(r.data.reachable).toBe(false);
    expect(r.data.path).toEqual([]);
    expect(r.data.totalWeight).toBeUndefined();
  });

  it("Yen: source === target yields one zero-length path", async () => {
    const g = load(3, [[0, 1], [1, 2]], false);
    const r = (await igraphYen(mod, g, "0_1", "0_1", 3)).result;
    expect(r.data.paths.map((p) => p.path)).toEqual([[label(1)]]);
  });
});
