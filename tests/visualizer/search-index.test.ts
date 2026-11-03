import { describe, expect, test } from "vitest";

import {
  buildSearchLabels,
  filterNodesBySearchLabel,
} from "~/features/visualizer/renderer/header/search-index";
import type { GraphNode } from "~/features/visualizer/types";

function node(id: string): GraphNode {
  return {
    id,
    _primaryKey: "id",
    _primaryKeyValue: id,
    tableName: "Person",
  };
}

describe("search labels", () => {
  test("matches the same labels a case-insensitive includes scan would", () => {
    const nodes = [node("Ada"), node("Grace"), node("Alan")];
    const labels = buildSearchLabels(nodes, (item) => item.id);
    expect(filterNodesBySearchLabel(nodes, labels, "a").map((item) => item.id)).toEqual([
      "Ada",
      "Grace",
      "Alan",
    ]);
    expect(filterNodesBySearchLabel(nodes, labels, "GR").map((item) => item.id)).toEqual([
      "Grace",
    ]);
    expect(filterNodesBySearchLabel(nodes, labels, "")).toBe(nodes);
  });

  test("does not read node labels again while the node array is unchanged", () => {
    const nodes = [node("Ada"), node("Grace")];
    let reads = 0;
    const labels = buildSearchLabels(nodes, (item) => {
      reads += 1;
      return item.id;
    });
    filterNodesBySearchLabel(nodes, labels, "ad");
    filterNodesBySearchLabel(nodes, labels, "gr");
    expect(reads).toBe(nodes.length);
  });
});
