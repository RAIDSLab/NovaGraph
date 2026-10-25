import { describe, expect, test } from "vitest";

import {
  createSyncCoalescer,
  GRAPH_SYNC_SUPERSEDED,
} from "~/igraph/utils/syncCoalescer";

describe("createSyncCoalescer", () => {
  test("three overlapping schedules run twice and the second uses the latest snapshot", async () => {
    const started: string[] = [];
    const blockers: Array<() => void> = [];

    const coalescer = createSyncCoalescer<string>({
      run: (payload) =>
        new Promise((resolve) => {
          started.push(payload ?? "fallback");
          blockers.push(() => resolve(`ok:${payload}`));
        }),
    });

    const first = coalescer.schedule("A");
    await Promise.resolve();
    expect(started).toEqual(["A"]);

    const second = coalescer.schedule("B");
    const third = coalescer.schedule("C");
    expect(started).toEqual(["A"]);

    blockers[0]();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual(["A", "C"]);

    blockers[1]();
    await expect(first).resolves.toBe("ok:C");
    await expect(second).resolves.toBe("ok:C");
    await expect(third).resolves.toBe("ok:C");
  });

  test("fallback schedule during inflight does not clobber a pending snapshot", async () => {
    const started: Array<string | undefined> = [];
    const blockers: Array<() => void> = [];

    const coalescer = createSyncCoalescer<string>({
      run: (payload) =>
        new Promise((resolve) => {
          started.push(payload);
          blockers.push(() => resolve(`ok:${payload ?? "fallback"}`));
        }),
    });

    const first = coalescer.schedule("keep-me");
    await Promise.resolve();
    const fallback = coalescer.schedule();
    blockers[0]();
    await Promise.resolve();
    await Promise.resolve();

    expect(started).toEqual(["keep-me"]);
    blockers[1]?.();
    await first;
    await fallback;
    expect(started).toEqual(["keep-me"]);
  });

  test("superseded run still drains the latest pending snapshot", async () => {
    let calls = 0;
    const coalescer = createSyncCoalescer<string>({
      run: async (payload) => {
        calls += 1;
        if (calls === 1) {
          throw new Error(GRAPH_SYNC_SUPERSEDED);
        }
        return `ok:${payload}`;
      },
    });

    const first = coalescer.schedule("stale");
    const second = coalescer.schedule("fresh");
    await expect(first).resolves.toBe("ok:fresh");
    await expect(second).resolves.toBe("ok:fresh");
    expect(calls).toBe(2);
  });
});
