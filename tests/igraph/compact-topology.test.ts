import { describe, expect, test } from "vitest";

import {
  parseFromCompact,
  toCompactTopology,
} from "~/igraph/utils/parseKuzuToIgraphInput";
import { computeTopologyFingerprintFromInput } from "~/igraph/utils/graphFingerprint";
import type { GraphEdge, GraphNode } from "~/features/visualizer/types";

const nodes: GraphNode[] = [
  {
    id: "Person:a",
    _primaryKey: "name",
    _primaryKeyValue: "a",
    tableName: "Person",
  },
  {
    id: "Person:b",
    _primaryKey: "name",
    _primaryKeyValue: "b",
    tableName: "Person",
  },
];

const edges: GraphEdge[] = [
  { source: "Person:a", target: "Person:b", tableName: "KNOWS" },
];

describe("toCompactTopology", () => {
  test("omits node attributes and schema while preserving ids and labels", () => {
    const compact = toCompactTopology(
      [
        {
          ...nodes[0],
          attributes: { age: 31 },
        },
        nodes[1],
      ],
      edges,
      true
    );

    expect(compact.nodeIds).toHaveLength(2);
    expect(compact.labels[0]).toBe("a (Person)");
    expect(compact.src).toBeInstanceOf(Int32Array);
    expect(compact.dst).toBeInstanceOf(Int32Array);
    expect(compact).not.toHaveProperty("nodes");
    expect(compact).not.toHaveProperty("nodeTables");
    expect(compact.topologyVersion).toBe(
      computeTopologyFingerprintFromInput({
        nodes: compact.nodeIds.length,
        src: compact.src,
        dst: compact.dst,
        weight: compact.weight,
      })
    );
  });

  test("directed flag does not change topologyVersion", () => {
    const directed = toCompactTopology(nodes, edges, true);
    const undirected = toCompactTopology(nodes, edges, false);
    expect(directed.topologyVersion).toBe(undirected.topologyVersion);
  });

  test("reads the weight column once per edge table", () => {
    const weighted: GraphEdge[] = [
      { source: "Person:a", target: "Person:b", tableName: "KNOWS", attributes: { Weight: 2.5 } },
      { source: "Person:b", target: "Person:a", tableName: "KNOWS", attributes: { Weight: "x" } },
      { source: "Person:a", target: "Person:a", tableName: "LIKES", attributes: { since: 2020 } },
    ];
    const compact = toCompactTopology(nodes, weighted, true);
    expect(Array.from(compact.weight ?? [])).toEqual([2.5, 0, 0]);
    expect(toCompactTopology(nodes, edges, true).weight).toBeUndefined();
  });

  test("parseFromCompact rebuilds id maps for algorithm wrappers", () => {
    const compact = toCompactTopology(nodes, edges, true);
    const parse = parseFromCompact(compact, false);
    expect(parse.IgraphInput.directed).toBe(false);
    expect(parse.KuzuToIgraphMap.get("Person:a")).toBe(0);
    expect(parse.nodesMap.get("Person:a")?.tableName).toBe("Person");
  });
});
