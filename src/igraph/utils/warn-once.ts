export function createWarnBatch(
  log: (message: string) => void = console.warn
) {
  let count = 0;
  let scheduled = false;

  return {
    note(message: string) {
      count += 1;
      if (count === 1) log(message);
    },
    finish(totalMessage: (total: number) => string) {
      if (count > 1) log(totalMessage(count));
      count = 0;
    },
    scheduleFinish(totalMessage: (total: number) => string) {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        this.finish(totalMessage);
      });
    },
  };
}
