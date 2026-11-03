import { describe, expect, test } from "vitest";

import { createIdbfsSaveScheduler } from "~/kuzu/services/workers/idbfs-save-scheduler";

describe("createIdbfsSaveScheduler", () => {
  test("later schedules replace the pending write", async () => {
    const pending: Array<() => void> = [];
    let writes = 0;
    const saves = createIdbfsSaveScheduler({
      write: async () => {
        writes += 1;
      },
      schedule: (callback) => {
        pending.push(callback);
        return pending.length as unknown as ReturnType<typeof setTimeout>;
      },
      cancel: () => {
        pending.length = 0;
      },
    });

    saves.schedule();
    saves.schedule();
    expect(pending).toHaveLength(1);
    pending[0]();
    await Promise.resolve();
    expect(writes).toBe(1);
  });

  test("flush writes immediately and drops the pending timer", async () => {
    const pending: Array<() => void> = [];
    let writes = 0;
    const saves = createIdbfsSaveScheduler({
      write: async () => {
        writes += 1;
      },
      schedule: (callback) => {
        pending.push(callback);
        return pending.length as unknown as ReturnType<typeof setTimeout>;
      },
      cancel: () => {
        pending.length = 0;
      },
    });

    saves.schedule();
    saves.schedule();
    await saves.flush();
    expect(writes).toBe(1);
    expect(pending).toHaveLength(0);
  });
});
