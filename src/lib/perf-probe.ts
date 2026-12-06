import { isBenchmarkTimingEnabled } from "~/igraph/benchmark-timing";

/**
 * Phase timings collected on `globalThis.__novagraphPerf`. Active only when
 * VITE_BENCHMARK_TIMING is on; otherwise every helper is a pass-through.
 */
export type PerfEntry = {
  name: string;
  ms: number;
  ts: number;
  detail?: Record<string, unknown>;
};

type PerfGlobal = {
  entries: PerfEntry[];
  [key: string]: unknown;
};

const perfGlobal = (): PerfGlobal | null => {
  if (!isBenchmarkTimingEnabled()) return null;
  const host = globalThis as { __novagraphPerf?: PerfGlobal };
  host.__novagraphPerf ??= { entries: [] };
  return host.__novagraphPerf;
};

export function perfRecord(
  name: string,
  ms: number,
  detail?: Record<string, unknown>
) {
  perfGlobal()?.entries.push({ name, ms, ts: performance.now(), detail });
}

export function perfTime<T>(
  name: string,
  fn: () => T,
  detail?: Record<string, unknown>
): T {
  if (!perfGlobal()) return fn();
  const start = performance.now();
  try {
    return fn();
  } finally {
    perfRecord(name, performance.now() - start, detail);
  }
}

export async function perfTimeAsync<T>(
  name: string,
  fn: () => Promise<T>,
  detail?: Record<string, unknown>
): Promise<T> {
  if (!perfGlobal()) return fn();
  const start = performance.now();
  try {
    return await fn();
  } finally {
    perfRecord(name, performance.now() - start, detail);
  }
}

/** Hand an object to the harness, e.g. the visualizer store. */
export function perfExpose(key: string, value: unknown) {
  const g = perfGlobal();
  if (g) g[key] = value;
}
