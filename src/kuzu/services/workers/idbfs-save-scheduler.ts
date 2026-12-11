export const IDBFS_SAVE_DELAY_MS = 400;

export function createIdbfsSaveScheduler(options: {
  write: () => Promise<void>;
  delayMs?: number;
  schedule?: (
    callback: () => void,
    delayMs: number
  ) => ReturnType<typeof setTimeout>;
  cancel?: (timer: ReturnType<typeof setTimeout>) => void;
}) {
  const delayMs = options.delayMs ?? IDBFS_SAVE_DELAY_MS;
  const schedule = options.schedule ?? setTimeout;
  const cancel = options.cancel ?? clearTimeout;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // One syncfs at a time. Two overlapping reconciles snapshot different
  // trees and the later one deletes files the earlier one just stored.
  let queue: Promise<void> = Promise.resolve();

  const enqueue = () => {
    const job = queue.then(() => options.write());
    queue = job.then(
      () => undefined,
      () => undefined
    );
    return job;
  };

  return {
    schedule() {
      if (timer != null) cancel(timer);
      timer = schedule(() => {
        timer = null;
        void enqueue().catch((error) => {
          console.warn("[IDBFS] Scheduled save failed:", error);
        });
      }, delayMs);
    },
    async flush() {
      if (timer != null) {
        cancel(timer);
        timer = null;
      }
      await enqueue();
    },
  };
}
