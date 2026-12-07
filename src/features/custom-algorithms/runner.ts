/**
 * The host side: compile in a long-lived worker, run each algorithm in a
 * fresh worker with a time limit. Worker creation is injectable so the
 * timeout and error paths can be tested without a browser.
 */
import type { CompileResult } from "./compile";
import type { CustomManifest } from "./contract";
import type { ExecuteResult } from "./execute";
import type { CsrGraph } from "./graph-input";

export type CompileRequest = {
  id: number;
  manifest: CustomManifest;
  body: string;
};
export type CompileResponse = { id: number; result: CompileResult };
export type RunRequest = {
  wasm: Uint8Array;
  manifest: CustomManifest;
  graph: CsrGraph;
  args: number[];
  seed: number;
  body?: string;
};

/** The part of a Worker the runner uses. */
export type WorkerLike = {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
};

export const DEFAULT_RUN_TIMEOUT_MS = 30_000;
export const COMPILE_TIMEOUT_MS = 60_000;

const browserCompileWorker = (): WorkerLike =>
  new Worker(new URL("./compile.worker.ts", import.meta.url), {
    type: "module",
  });
const browserRunWorker = (): WorkerLike =>
  new Worker(new URL("./run.worker.ts", import.meta.url), { type: "module" });

const cancelledCompile = (): CompileResult => ({
  ok: false,
  stage: "compile",
  diagnostics: [
    {
      code: "AS",
      message: "Compiling was cancelled.",
      line: null,
      column: null,
    },
  ],
  ms: 0,
});

const workerError = (event: ErrorEvent) =>
  event.message || "The worker failed to start.";

export class CustomAlgorithmRunner {
  private compiler: WorkerLike | null = null;
  private nextId = 1;
  private pending = new Map<number, (result: CompileResult) => void>();

  constructor(
    private readonly createCompileWorker: () => WorkerLike = browserCompileWorker,
    private readonly createRunWorker: () => WorkerLike = browserRunWorker
  ) {}

  private compileWorker(): WorkerLike {
    if (this.compiler) return this.compiler;
    const worker = this.createCompileWorker();
    worker.onmessage = (event: MessageEvent<CompileResponse>) => {
      const resolve = this.pending.get(event.data.id);
      this.pending.delete(event.data.id);
      resolve?.(event.data.result);
    };
    worker.onerror = (event) => this.failAll(workerError(event));
    this.compiler = worker;
    return worker;
  }

  /** Every waiting compile gets the error; the next one starts a fresh worker. */
  private failAll(message: string) {
    this.compiler?.terminate();
    this.compiler = null;
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const resolve of waiting) {
      resolve({
        ok: false,
        stage: "compile",
        diagnostics: [{ code: "AS", message, line: null, column: null }],
        ms: 0,
      });
    }
  }

  /**
   * Compile in the shared worker. A cancel stops the worker (the compiler
   * loads again on the next compile) and fails what was waiting on it.
   */
  compile(
    manifest: CustomManifest,
    body: string,
    timeoutMs = COMPILE_TIMEOUT_MS,
    signal?: AbortSignal
  ): Promise<CompileResult> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve(cancelledCompile());
        return;
      }
      const onAbort = () => this.failAll("Compiling was cancelled.");
      const timer = setTimeout(
        () => this.failAll(`Compiling took longer than ${timeoutMs / 1000} s.`),
        timeoutMs
      );
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, (result) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(result);
      });
      this.compileWorker().postMessage({
        id,
        manifest,
        body,
      } satisfies CompileRequest);
    });
  }

  /** Run in a fresh worker, stopped on timeout or when `signal` aborts. */
  run(
    request: RunRequest,
    timeoutMs = DEFAULT_RUN_TIMEOUT_MS,
    signal?: AbortSignal
  ): Promise<ExecuteResult> {
    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve({ ok: false, error: "The run was cancelled.", ms: 0 });
        return;
      }
      const worker = this.createRunWorker();
      const started = performance.now();
      let settled = false;
      const onAbort = () =>
        finish({
          ok: false,
          error: "The run was cancelled.",
          ms: performance.now() - started,
        });
      signal?.addEventListener("abort", onAbort, { once: true });
      const finish = (result: ExecuteResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        worker.terminate();
        resolve(result);
      };
      const timer = setTimeout(
        () =>
          finish({
            ok: false,
            error: `The algorithm ran longer than ${timeoutMs / 1000} s and was stopped.`,
            ms: performance.now() - started,
          }),
        timeoutMs
      );
      worker.onmessage = (event: MessageEvent<ExecuteResult>) =>
        finish(event.data);
      worker.onerror = (event) =>
        finish({
          ok: false,
          error: workerError(event),
          ms: performance.now() - started,
        });
      // The graph is copied, not transferred: it is reused for the next run.
      worker.postMessage(request);
    });
  }

  dispose() {
    this.failAll("The runner was closed.");
  }
}

/**
 * One runner for the AI panel and the Code tab: its compile worker (and the
 * ~3 MB compiler) starts on the first compile; each run gets a fresh worker.
 */
let shared: CustomAlgorithmRunner | null = null;

export const sharedCustomRunner = (): CustomAlgorithmRunner =>
  (shared ??= new CustomAlgorithmRunner());
