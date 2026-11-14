import { describe, expect, test } from "vitest";

import { prepareExportPayload } from "~/features/visualizer/export/prepare-export-payload";
import { OUTPUT_TABLE_CAP } from "~/features/visualizer/result-caps";
import { parseScoreResult, scatterFloat64 } from "~/igraph/utils/denseResult";
import { toCompactTopology } from "~/igraph/utils/parseKuzuToIgraphInput";
import type { GraphEdge, GraphNode } from "~/features/visualizer/types";

const node = (id: string, pk: string): GraphNode => ({
  id,
  _primaryKey: "name",
  _primaryKeyValue: pk,
  tableName: "Person",
});

describe("cosmograph alignment", () => {
  test("numbers igraph vertices in store order", () => {
    const nodes = [node("a", "A"), node("b", "B"), node("c", "C")];
    const edges: GraphEdge[] = [
      { source: "c", target: "a", tableName: "KNOWS" },
    ];
    const compact = toCompactTopology(nodes, edges, false);
    expect(Array.from(compact.cosmographIndex)).toEqual([0, 1, 2]);
    expect(Array.from(compact.src)).toEqual([2]);
    expect(Array.from(compact.dst)).toEqual([0]);
    expect(compact.labels[2]).toBe("C (Person)");
  });

  test("rejects an edge to an undeclared node", () => {
    const nodes = [node("a", "A")];
    const edges: GraphEdge[] = [
      { source: "a", target: "z", tableName: "KNOWS" },
    ];
    expect(() => toCompactTopology(nodes, edges, true)).toThrow(
      /Inconsistent graph/
    );
  });

  test("scatters igraph scores into store order", () => {
    const aligned = scatterFloat64(
      Float64Array.from([10, 20, 30]),
      Int32Array.from([2, 0, 1]),
      3
    );
    expect(Array.from(aligned)).toEqual([20, 30, 10]);
  });
});

describe("parseScoreResult", () => {
  test("keeps full scores and only materializes a top-k table", () => {
    const nodes = [node("a", "A"), node("b", "B"), node("c", "C")];
    const compact = toCompactTopology(nodes, [], false);
    const parsed = parseScoreResult(
      {
        IgraphInput: {
          nodes: 3,
          src: compact.src,
          dst: compact.dst,
          directed: false,
        },
        KuzuToIgraphMap: new Map(nodes.map((item, index) => [item.id, index])),
        IgraphToKuzuMap: new Map(nodes.map((item, index) => [index, item.id])),
        nodesMap: new Map(nodes.map((item) => [item.id, item])),
        cosmographIndex: compact.cosmographIndex,
        labels: compact.labels,
      },
      {
        mode: 4,
        scores: Float64Array.from([1, 5, 3]),
        sizes: Float32Array.from([6, 20, 12]),
        data: { algorithm: "PageRank", damping: "0.8500" },
      },
      { listKey: "centralities", valueKey: "centrality", visual: "size" }
    );

    expect(parsed.colorMap).toEqual({});
    expect(Array.from(parsed.data.scores as Float64Array)).toEqual([1, 5, 3]);
    expect(parsed.nodeSize).toBeInstanceOf(Float32Array);
    const table = parsed.data.centralities as {
      node: string;
      centrality: number;
    }[];
    expect(table.map((item) => item.node)).toEqual([
      "B (Person)",
      "C (Person)",
      "A (Person)",
    ]);
    expect(parsed.data.totalCount).toBe(3);
    expect(parsed.data.truncated).toBe(false);
    expect(table.length).toBeLessThanOrEqual(OUTPUT_TABLE_CAP);
  });
});

describe("prepareExportPayload", () => {
  test("truncates the output table and records the counts", () => {
    const centralities = Array.from(
      { length: OUTPUT_TABLE_CAP + 5 },
      (_, index) => ({
        node: `n${index}`,
        centrality: index,
      })
    );
    const payload = prepareExportPayload({
      colorMap: { keep: 1 },
      nodeSize: new Float32Array([1, 2]),
      data: {
        algorithm: "Degree",
        scores: new Float64Array([1, 2, 3]),
        centralities,
      },
    });
    const data = payload.data as {
      centralities: unknown[];
      shownCount: number;
      totalCount: number;
      truncated: boolean;
      scores?: unknown;
    };
    expect(data.centralities).toHaveLength(OUTPUT_TABLE_CAP);
    expect(data.shownCount).toBe(OUTPUT_TABLE_CAP);
    expect(data.totalCount).toBe(OUTPUT_TABLE_CAP + 5);
    expect(data.truncated).toBe(true);
    expect(data.scores).toBeUndefined();
    expect(payload.nodeSize).toBeUndefined();
    expect(payload.colorMap).toEqual({ keep: 1 });
  });
});
