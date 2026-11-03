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
  let writing: Promise<void> | null = null;

  const writeNow = () => {
    const job = options.write().finally(() => {
      if (writing === job) writing = null;
    });
    writing = job;
    return job;
  };

  return {
    schedule() {
      if (timer != null) cancel(timer);
      timer = schedule(() => {
        timer = null;
        void writeNow();
      }, delayMs);
    },
    async flush() {
      if (timer != null) {
        cancel(timer);
        timer = null;
      }
      if (writing) await writing;
      await writeNow();
    },
  };
}
