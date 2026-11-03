import { describe, expect, test } from "vitest";

import { createWarnBatch } from "~/igraph/utils/warn-once";

describe("createWarnBatch", () => {
  test("logs the first warning and a total when there is more than one", () => {
    const lines: string[] = [];
    const batch = createWarnBatch((message) => lines.push(message));
    batch.note("missing 1");
    batch.note("missing 2");
    batch.note("missing 3");
    batch.finish((total) => `missing ${total}`);
    expect(lines).toEqual(["missing 1", "missing 3"]);
  });

  test("a single warning stays one line", () => {
    const lines: string[] = [];
    const batch = createWarnBatch((message) => lines.push(message));
    batch.note("only");
    batch.finish((total) => `total ${total}`);
    expect(lines).toEqual(["only"]);
  });

  test("schedules the total once for the whole batch", async () => {
    const lines: string[] = [];
    const batch = createWarnBatch((message) => lines.push(message));
    batch.note("missing 1");
    batch.note("missing 2");
    batch.scheduleFinish((total) => `missing ${total}`);
    batch.scheduleFinish((total) => `other ${total}`);
    await Promise.resolve();
    expect(lines).toEqual(["missing 1", "missing 2"]);
  });
});
