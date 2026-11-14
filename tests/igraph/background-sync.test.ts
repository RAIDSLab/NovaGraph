import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: { info: vi.fn() } }));

const { IgraphController, BACKGROUND_SYNC_DELAY_MS } = await import(
  "~/igraph/IgraphController"
);

type Snapshot = Parameters<
  InstanceType<typeof IgraphController>["holdGraphSync"]
>[0];

const snapshot = (tag: string) =>
  ({ nodes: [], edges: [], nodeTables: [], edgeTables: [], tag }) as Snapshot;

function controllerWithSpy() {
  const controller = new IgraphController(
    async () => ({ nodes: [], edges: [], nodeTables: [], edgeTables: [] }),
    () => true
  );
  const synced: unknown[] = [];
  (controller as unknown as { _scheduleSync: unknown })._scheduleSync = vi.fn(
    async (payload?: unknown) => {
      synced.push(payload);
      return "v";
    }
  );
  return { controller, synced };
}

describe("background igraph sync", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("coalesces a burst of edits into one sync of the latest snapshot", async () => {
    const { controller, synced } = controllerWithSpy();
    controller.scheduleBackgroundGraphSync(snapshot("a"));
    controller.scheduleBackgroundGraphSync(snapshot("b"));
    controller.scheduleBackgroundGraphSync(snapshot("c"));
    expect(synced).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_DELAY_MS);
    expect(synced).toEqual([snapshot("c")]);
  });

  it("flushes the pending snapshot when an algorithm run starts", async () => {
    const { controller, synced } = controllerWithSpy();
    controller.scheduleBackgroundGraphSync(snapshot("edited"));
    const ensure = (
      controller as unknown as { _ensureGraphSyncedForRun: () => Promise<string> }
    )._ensureGraphSyncedForRun.bind(controller);

    await ensure();
    expect(synced[0]).toEqual(snapshot("edited"));

    const before = synced.length;
    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_DELAY_MS * 2);
    expect(synced).toHaveLength(before);
  });

  it("drops a pending sync when a large graph is held instead", async () => {
    const { controller, synced } = controllerWithSpy();
    controller.scheduleBackgroundGraphSync(snapshot("small"));
    controller.holdGraphSync(snapshot("large"));

    await vi.advanceTimersByTimeAsync(BACKGROUND_SYNC_DELAY_MS * 2);
    expect(synced).toHaveLength(0);
  });
});
