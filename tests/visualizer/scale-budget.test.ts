import { describe, expect, test } from "vitest";

import {
  IGRAPH_DEFER_EDGES,
  IGRAPH_DEFER_NODES,
  IMPORT_REJECT_EDGES,
  IMPORT_REJECT_NODES,
  countJsonRecords,
  countTableRows,
  exceedsImportBudget,
  shouldDeferIgraphSync,
} from "~/features/visualizer/scale-budget";

describe("scale budget", () => {
  test("defers igraph sync only above the starting gates", () => {
    expect(shouldDeferIgraphSync(IGRAPH_DEFER_NODES, IGRAPH_DEFER_EDGES)).toBe(
      false
    );
    expect(shouldDeferIgraphSync(IGRAPH_DEFER_NODES + 1, 0)).toBe(true);
    expect(shouldDeferIgraphSync(0, IGRAPH_DEFER_EDGES + 1)).toBe(true);
  });

  test("rejects import only above the hard gates", () => {
    expect(exceedsImportBudget(IMPORT_REJECT_NODES, IMPORT_REJECT_EDGES)).toBe(
      false
    );
    expect(exceedsImportBudget(IMPORT_REJECT_NODES + 1, 1)).toBe(true);
    expect(exceedsImportBudget(1, IMPORT_REJECT_EDGES + 1)).toBe(true);
  });

  test("counts data rows and json arrays", () => {
    expect(countTableRows("id,name\na,Ada\nb,Grace\n")).toBe(2);
    expect(countJsonRecords('[{"id":"a"},{"id":"b"}]')).toBe(2);
    expect(countJsonRecords('{"id":"a"}')).toBe(0);
  });
});
