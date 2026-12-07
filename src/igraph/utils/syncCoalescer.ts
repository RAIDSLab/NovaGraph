/**
 * Latest-wins coalescer for background graph sync.
 *
 * Concurrent schedule() calls overwrite a single pending payload. When the
 * in-flight run finishes, pending work is drained so the latest snapshot is
 * not dropped — and callers awaiting the same promise wait until idle.
 */

export const GRAPH_SYNC_SUPERSEDED =
  "Graph sync was superseded by a newer graph change";

export function isGraphSyncSupersededError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes("superseded by a newer graph change")
  );
}

export type SyncCoalescer<T> = {
  schedule: (payload?: T) => Promise<string | null>;
  isInFlight: () => boolean;
};

export function createSyncCoalescer<T>(options: {
  run: (payload: T | undefined) => Promise<string>;
}): SyncCoalescer<T> {
  let inflight: Promise<string | null> | null = null;
  let pending: T | undefined;
  let hasPending = false;
  /** True when pending was an explicit snapshot; fallback schedules must not clobber it. */
  let pendingIsSnapshot = false;

  const drain = async (): Promise<string | null> => {
    let last: string | null = null;
    try {
      while (true) {
        const payload = pending;
        const useSnapshot = pendingIsSnapshot;
        hasPending = false;
        pending = undefined;
        pendingIsSnapshot = false;

        try {
          last = await options.run(useSnapshot ? payload : undefined);
        } catch (error) {
          if (isGraphSyncSupersededError(error)) {
            last = null;
          } else {
            throw error;
          }
        }

        if (!hasPending) {
          return last;
        }
      }
    } finally {
      inflight = null;
    }
  };

  const schedule = (payload?: T): Promise<string | null> => {
    if (payload !== undefined) {
      pending = payload;
      hasPending = true;
      pendingIsSnapshot = true;
    } else if (!inflight) {
      hasPending = true;
      pendingIsSnapshot = false;
      pending = undefined;
    }

    if (!inflight) {
      inflight = drain();
    }
    return inflight;
  };

  return {
    schedule,
    isInFlight: () => inflight !== null,
  };
}
