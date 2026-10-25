import { describe, expect, test } from "vitest";

import { selectTopKIndices } from "~/features/visualizer/algorithms/components/select-top-k";
import { OUTPUT_TABLE_CAP } from "~/features/visualizer/result-caps";
import { validateJaccardNodes } from "~/features/visualizer/algorithms/implementations/similarity-matching/jaccard-validator";

describe("selectTopKIndices", () => {
  test("returns the highest scores without requiring a full clone sort of the tail", () => {
    const scores = [1, 50, 3, 40, 2, 30, Number.NaN, 20];
    const indices = selectTopKIndices(
      scores.length,
      3,
      (index) => scores[index]
    );
    expect(indices.map((index) => scores[index])).toEqual([50, 40, 30]);
  });

  test("caps a large list at the output table size", () => {
    const count = OUTPUT_TABLE_CAP + 250;
    const indices = selectTopKIndices(
      count,
      OUTPUT_TABLE_CAP,
      (index) => index
    );
    expect(indices).toHaveLength(OUTPUT_TABLE_CAP);
    expect(indices[0]).toBe(count - 1);
    expect(indices[OUTPUT_TABLE_CAP - 1]).toBe(count - OUTPUT_TABLE_CAP);
  });
});

describe("validateJaccardNodes", () => {
  test("requires at least two nodes and rejects 33", () => {
    expect(validateJaccardNodes(["a"]).success).toBe(false);
    expect(validateJaccardNodes(["a", "b"]).success).toBe(true);
    const tooMany = validateJaccardNodes(
      Array.from({ length: 33 }, (_, i) => i)
    );
    expect(tooMany.success).toBe(false);
    expect(tooMany.message).toMatch(/32/);
  });
});
