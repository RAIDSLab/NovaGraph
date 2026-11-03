import { describe, expect, test } from "vitest";

import { shouldKeepCanvasOnQueryError } from "~/features/visualizer/drawer/query-error";

describe("shouldKeepCanvasOnQueryError", () => {
  test("keeps the canvas when preflight asks to preserve the graph", () => {
    expect(shouldKeepCanvasOnQueryError({ preserveGraph: true })).toBe(true);
    expect(shouldKeepCanvasOnQueryError({})).toBe(false);
  });
});
