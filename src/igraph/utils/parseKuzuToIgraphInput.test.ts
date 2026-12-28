/** Missing weights, checked with Dijkstra on the compiled igraph WASM. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { beforeAll, describe, expect, test } from "vitest";

import {
  parseFromCompact,
  parseKuzuToIgraphInput,
  toCompactTopology,
} from "./parseKuzuToIgraphInput";

import type { GraphEdge, GraphNode } from "~/features/visualizer/types";
import createModule from "~/graph";
import { igraphDijkstraAToAll } from "~/igraph/algorithms/PathFinding/IgraphDijkstraAtoAll";
import { igraphDijkstraAToB } from "~/igraph/algorithms/PathFinding/IgraphDijkstraAtoB";
import type { GraphModule } from "~/igraph/types";

let mod: GraphModule;

beforeAll(async () => {
  const wasmBinary = readFileSync(resolve(__dirname, "../../graph.wasm"));
  mod = (await createModule({ wasmBinary } as never)) as GraphModule;
});

const nodes: GraphNode[] = [0, 1, 2, 3, 4].map((i) => ({
  id: `0_${i}`,
  _primaryKey: "id",
  _primaryKeyValue: `n${i}`,
  tableName: "N",
}));

const edge = (s: number, t: number, attributes?: object) =>
  ({
    source: `0_${s}`,
    target: `0_${t}`,
    tableName: "E",
    attributes,
  }) as GraphEdge;

// The first edge has no attributes; the others are null, numeric or text.
const edges = [
  edge(1, 2),
  edge(2, 3, { weight: null }),
  edge(0, 1, { weight: 5 }),
  edge(0, 2, { weight: 7 }),
  edge(3, 4, { weight: "x" }),
];

describe("an edge without a numeric weight counts 1 once some edge has one", () => {
  test.each([
    [
      "toCompactTopology",
      () => parseFromCompact(toCompactTopology(nodes, edges, true), true),
    ],
    [
      "parseKuzuToIgraphInput",
      () => parseKuzuToIgraphInput(nodes, edges, true),
    ],
  ] as const)("Dijkstra distances after %s", async (_, parse) => {
    const graph = parse();
    const { nodes: n, src, dst, directed, weight } = graph.IgraphInput;
    mod.create_graph_from_kuzu_to_igraph(n, src, dst, directed, weight);
    try {
      const all = (await igraphDijkstraAToAll(mod, graph, "0_0")).result;
      const distance = Object.fromEntries(
        all.data.paths.map((path) => [path.target, path.weight])
      );
      expect(distance).toMatchObject({
        "n1 (N)": 5,
        "n2 (N)": 6,
        "n3 (N)": 7,
        "n4 (N)": 8,
      });
      const one = (await igraphDijkstraAToB(mod, graph, "0_0", "0_4")).result;
      expect(one.data.totalWeight).toBe(8);
    } finally {
      mod.cleanupGraph();
    }
  });
});
