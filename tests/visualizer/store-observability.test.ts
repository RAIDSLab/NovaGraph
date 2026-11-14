import { autorun, isObservable } from "mobx";
import { describe, expect, it, vi } from "vitest";

vi.mock("~/MainController", () => ({ controller: {} }));

const { default: VisualizerStore, emptyDrawerState } = await import(
  "~/features/visualizer/store"
);

const graph = () => ({
  nodes: [{ id: "0_0", _primaryKey: "id", _primaryKeyValue: 1, tableName: "T" }],
  nodesMap: new Map(),
  edges: [],
  nodeTables: [],
  nodeTablesMap: new Map(),
  edgeTables: [],
  edgeTablesMap: new Map(),
  directed: true,
});

describe("VisualizerStore observability", () => {
  it("keeps the graph by reference but reacts when it is replaced", () => {
    const store = new VisualizerStore();
    const seen: number[] = [];
    const dispose = autorun(() => {
      seen.push(store.database?.graph.nodes.length ?? -1);
    });

    const first = graph();
    store.setDatabase({ name: "db", persistent: false, graph: first });
    expect(store.database?.graph).toBe(first);
    expect(isObservable(store.database?.graph.nodes)).toBe(false);

    const second = graph();
    second.nodes = [];
    store.setDatabase({ name: "db", persistent: false, graph: second });

    expect(seen).toEqual([-1, 1, 0]);
    dispose();
  });

  it("reacts to drawer field writes without proxying the values", () => {
    const store = new VisualizerStore();
    store.setDatabase({ name: "db", persistent: false, graph: graph() });
    store.databaseDrawerStateMap.db = emptyDrawerState();

    const seen: unknown[] = [];
    const dispose = autorun(() => {
      seen.push(store.databaseDrawerStateMap.db?.activeResponse ?? null);
    });

    const response = { mode: 1, colorMap: { "0_0": 1 }, data: {} };
    store.setActiveResponse(response as never);

    expect(seen).toHaveLength(2);
    expect(store.databaseDrawerStateMap.db.activeResponse).toBe(response);
    expect(isObservable(response.colorMap)).toBe(false);

    store.setCode("MATCH (n) RETURN n");
    expect(store.databaseDrawerStateMap.db.code).toBe("MATCH (n) RETURN n");
    dispose();
  });
});
