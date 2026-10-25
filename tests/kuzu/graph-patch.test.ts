import { describe, expect, test } from "vitest";

import {
  graphNodeFromResult,
  patchCreatedEdge,
  patchCreatedNode,
  patchDeletedEdge,
  patchDeletedNode,
  patchUpdatedNode,
} from "~/kuzu/helpers/graph-patch";
import { readGraphRefresh } from "~/kuzu/helpers/graph-refresh";
import {
  createEdgeQuery,
  createNodeQuery,
  deleteNodeQuery,
  updateNodeQuery,
} from "~/kuzu/helpers/KuzuQueryBuilder";
import type {
  EdgeSchema,
  GraphNode,
  GraphSnapshotState,
} from "~/features/visualizer/types";

const person = (id: string, name: string): GraphNode => ({
  id,
  _primaryKey: "id",
  _primaryKeyValue: name,
  tableName: "Person",
  attributes: { name },
});

const emptyCache = (): GraphSnapshotState => ({
  nodes: [],
  edges: [],
  nodeTables: [],
  edgeTables: [],
});

describe("graph patch", () => {
  test("creates a node from a returned table_offset id without copying the old array", () => {
    const cache = emptyCache();
    cache.nodes = [person("0_1", "Ada")];
    const created = graphNodeFromResult(
      {
        successQueries: [
          {
            objects: [
              {
                n: {
                  _id: { table: 0, offset: 3 },
                  _label: "Person",
                  id: "Grace",
                  name: "Grace",
                },
              },
            ],
          },
        ],
      },
      { tableName: "Person", primaryKey: "id" }
    );

    expect(created?.id).toBe("0_3");
    expect(created?.attributes).toEqual({ name: "Grace" });

    const next = patchCreatedNode(cache, created!);
    expect(cache.nodes).toHaveLength(1);
    expect(next.nodes.map((node) => node.id)).toEqual(["0_1", "0_3"]);
  });

  test("delete removes the node and every incident edge", () => {
    const cache: GraphSnapshotState = {
      ...emptyCache(),
      nodes: [person("0_1", "Ada"), person("0_2", "Grace")],
      edges: [
        { source: "0_1", target: "0_2", tableName: "Knows" },
        { source: "0_2", target: "0_1", tableName: "Knows" },
        { source: "0_2", target: "0_2", tableName: "Knows" },
      ],
    };

    const next = patchDeletedNode(cache, "0_1");
    expect(next.nodes.map((node) => node.id)).toEqual(["0_2"]);
    expect(next.edges).toEqual([
      { source: "0_2", target: "0_2", tableName: "Knows" },
    ]);
    expect(cache.edges).toHaveLength(3);
  });

  test("update replaces the matching node and edge delete removes one parallel edge", () => {
    const cache: GraphSnapshotState = {
      ...emptyCache(),
      nodes: [person("0_1", "Ada")],
      edges: [
        { source: "0_1", target: "0_1", tableName: "Knows" },
        { source: "0_1", target: "0_1", tableName: "Knows" },
      ],
    };

    const updated = patchUpdatedNode(
      cache,
      "0_1",
      person("0_1", "Ada Lovelace")
    );
    expect(updated.nodes[0]?._primaryKeyValue).toBe("Ada Lovelace");

    const withoutOne = patchDeletedEdge(updated, "0_1", "0_1", "Knows");
    expect(withoutOne.edges).toHaveLength(1);

    const withEdge = patchCreatedEdge(withoutOne, {
      source: "0_1",
      target: "0_1",
      tableName: "Likes",
    });
    expect(withEdge.edges.map((edge) => edge.tableName)).toEqual([
      "Knows",
      "Likes",
    ]);
  });
});

describe("known writes skip the full graph dump", () => {
  const node = person("0_1", "Ada");
  const edgeTable = {
    tableName: "Knows",
    tableType: "REL",
    primaryKey: "",
    primaryKeyType: "STRING",
    properties: {},
    sourceTableName: "Person",
    targetTableName: "Person",
  } as EdgeSchema;

  test("create, update, and delete do not emit MATCH (n) RETURN n", () => {
    const queries = [
      createNodeQuery("Person", { name: { value: "Ada" } }),
      updateNodeQuery(node, {
        name: { value: "Grace", success: true, message: "" },
      }),
      deleteNodeQuery("Person", "id", "Ada"),
      createEdgeQuery(node, node, edgeTable, true),
    ];

    for (const query of queries) {
      expect(query).not.toContain("MATCH (n) RETURN n");
      expect(query).not.toContain("MATCH ()-[r]->()");
    }
    expect(queries[0]).toContain("RETURN n");
    expect(queries[1]).toContain("RETURN n");
    expect(queries[3]).toContain("RETURN e");
  });

  test("graph refresh defaults to a full snapshot", () => {
    expect(readGraphRefresh(undefined)).toBe("full");
    expect(readGraphRefresh("none")).toBe("none");
    expect(readGraphRefresh("schema")).toBe("schema");
    expect(readGraphRefresh("something-else")).toBe("full");
  });
});
