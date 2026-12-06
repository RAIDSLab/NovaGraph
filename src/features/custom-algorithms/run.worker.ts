/**
 * Runs one algorithm, once. The host starts a new worker per run and
 * terminates it on timeout, so a runaway loop cannot block the app.
 */
import { executeAlgorithm } from "./execute";
import type { RunRequest } from "./runner";

self.onmessage = (event: MessageEvent<RunRequest>) => {
  const { wasm, manifest, graph, args, seed, body } = event.data;
  const result = executeAlgorithm(wasm, manifest, graph, args, { seed, body });
  const transfer: ArrayBuffer[] = [];
  if (result.ok) {
    const o = result.output;
    if (o.kind === "node-scores") transfer.push(o.scores.buffer as ArrayBuffer);
    if (o.kind === "node-labels") transfer.push(o.labels.buffer as ArrayBuffer);
    if (o.kind === "node-list") transfer.push(o.nodes.buffer as ArrayBuffer);
  }
  (self as unknown as Worker).postMessage(result, transfer);
};
