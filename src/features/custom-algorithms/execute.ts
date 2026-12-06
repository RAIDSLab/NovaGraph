/**
 * Runs a compiled algorithm on a graph and checks what it produced. This is
 * synchronous and runs inside the run worker, which the host terminates
 * when it takes too long; it has no access to anything but the module and
 * the data passed in.
 */
import type { CustomManifest, OutputKind } from "./contract";
import type { CsrGraph } from "./graph-input";
import { bodyLine } from "./scaffold";

export type CustomOutput =
  | { kind: "node-scores"; scores: Float64Array }
  | { kind: "node-labels"; labels: Int32Array }
  | { kind: "node-list"; nodes: Int32Array }
  | { kind: "value"; value: number };

export type ExecuteResult =
  | { ok: true; output: CustomOutput; ms: number }
  | { ok: false; error: string; ms: number };

type Exports = {
  memory: WebAssembly.Memory;
  __setup: (
    n: number,
    m: number,
    outEdges: number,
    inEdges: number,
    directed: number,
    seed: number
  ) => void;
  __run: (...args: number[]) => void;
  __outOffsetsPtr: () => number;
  __outTargetsPtr: () => number;
  __outWeightsPtr: () => number;
  __inOffsetsPtr: () => number;
  __inTargetsPtr: () => number;
  __inWeightsPtr: () => number;
  __scoresPtr: () => number;
  __labelsPtr: () => number;
  __listPtr: () => number;
  __listLen: () => number;
  __getValue: () => number;
};

/** An AssemblyScript string in memory: UTF-16, byte length just before it. */
function readString(memory: WebAssembly.Memory, ptr: number): string {
  if (!ptr) return "";
  const bytes = new Uint32Array(memory.buffer, ptr - 4, 1)[0];
  return new TextDecoder("utf-16le").decode(
    new Uint8Array(memory.buffer, ptr, bytes)
  );
}

class AlgorithmAbort extends Error {}

/**
 * Where an abort happened, in words. Only an abort in the program's own
 * file has a line that can point into the body (or into the scaffold,
 * whose messages already name the API call). An abort inside the standard
 * library carries the library's line: it is explained by what that part
 * of the library does instead, since the body's line is not known.
 */
export function abortPlace(
  file: string,
  line: number,
  column: number,
  body?: string,
  message = ""
): string {
  if (file === "input.ts") {
    const at = body ? bodyLine(line, body) : null;
    return at?.inBody ? ` (line ${at.line}, col ${column})` : "";
  }
  if (/Invalid length/i.test(message)) {
    return " (an array was made with a length below 0 or too large for memory: size arrays by nodeCount() or edgeCount(), not by their product or a power of them)";
  }
  if (/^~lib\/(?:static)?array/.test(file)) {
    return " (an array read or write in your code, xs[k], used an index outside 0 .. length - 1: check loop bounds and indices computed from nodes, edges or degrees)";
  }
  if (/^~lib\/map/.test(file)) {
    return " (map.get(key) for a key the map does not hold: check map.has(key) first)";
  }
  if (/^~lib\/set/.test(file)) {
    return " (a Set operation on a value it does not hold: check set.has(value) first)";
  }
  return "";
}

function describeTrap(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/unreachable/i.test(message)) {
    return "The algorithm stopped with an unrecoverable error, most often by running out of memory (the limit is 1 GiB).";
  }
  if (/out of bounds/i.test(message))
    return "The algorithm accessed memory out of bounds.";
  if (/stack|recursion/i.test(message))
    return "The algorithm recursed too deeply; use a loop instead.";
  if (/divide by zero|integer overflow/i.test(message))
    return `Arithmetic error: ${message}.`;
  return message;
}

const NON_FINITE_SHOWN = 3;

/** Problems with an output, or null when it is usable. */
export function outputProblem(
  output: CustomOutput,
  nodeCount: number
): string | null {
  switch (output.kind) {
    case "node-scores": {
      const bad: number[] = [];
      output.scores.forEach((x, v) => {
        if (!Number.isFinite(x)) bad.push(v);
      });
      return bad.length
        ? `${bad.length} node scores are not finite numbers (NaN or infinity), for example node ${bad.slice(0, NON_FINITE_SHOWN).join(", ")}.`
        : null;
    }
    case "node-labels": {
      const bad = output.labels.findIndex((l) => l < -1);
      return bad >= 0
        ? `Node ${bad} has label ${output.labels[bad]}; labels must be -1 or more.`
        : null;
    }
    case "node-list":
      return output.nodes.length > nodeCount
        ? "The node list is longer than the graph."
        : null;
    case "value":
      return Number.isFinite(output.value)
        ? null
        : "The algorithm did not set a finite value: call setValue(x).";
  }
}

function readOutput(x: Exports, kind: OutputKind, n: number): CustomOutput {
  const buffer = x.memory.buffer;
  switch (kind) {
    case "node-scores":
      return {
        kind,
        scores: new Float64Array(buffer, x.__scoresPtr(), n).slice(),
      };
    case "node-labels":
      return {
        kind,
        labels: new Int32Array(buffer, x.__labelsPtr(), n).slice(),
      };
    case "node-list":
      return {
        kind,
        nodes: new Int32Array(buffer, x.__listPtr(), x.__listLen()).slice(),
      };
    case "value":
      return { kind, value: x.__getValue() };
  }
}

export function executeAlgorithm(
  wasm: Uint8Array | WebAssembly.Module,
  manifest: CustomManifest,
  graph: CsrGraph,
  args: readonly number[],
  options: { seed?: number; body?: string } = {}
): ExecuteResult {
  const started = performance.now();
  const done = (
    result: { ok: true; output: CustomOutput } | { ok: false; error: string }
  ): ExecuteResult => ({
    ...result,
    ms: performance.now() - started,
  });
  if (args.length !== manifest.params.length) {
    return done({
      ok: false,
      error: `Expected ${manifest.params.length} arguments, got ${args.length}.`,
    });
  }
  let memory: WebAssembly.Memory | null = null;
  const imports = {
    env: {
      abort(message: number, file: number, line: number, column: number) {
        const text = memory ? readString(memory, message) : "abort";
        const fileName = memory ? readString(memory, file) : "";
        throw new AlgorithmAbort(
          `${text}${abortPlace(fileName, line, column, options.body, text)}`
        );
      },
    },
  };
  let x: Exports;
  try {
    const module =
      wasm instanceof WebAssembly.Module
        ? wasm
        : new WebAssembly.Module(wasm as BufferSource);
    x = new WebAssembly.Instance(module, imports).exports as unknown as Exports;
    memory = x.memory;
    const n = graph.nodeCount;
    x.__setup(
      n,
      graph.edgeCount,
      graph.outTargets.length,
      graph.inTargets.length,
      graph.directed ? 1 : 0,
      options.seed ?? 1
    );
    const buffer = x.memory.buffer;
    new Int32Array(buffer, x.__outOffsetsPtr(), n + 1).set(graph.outOffsets);
    new Int32Array(buffer, x.__outTargetsPtr(), graph.outTargets.length).set(
      graph.outTargets
    );
    new Float64Array(buffer, x.__outWeightsPtr(), graph.outWeights.length).set(
      graph.outWeights
    );
    new Int32Array(buffer, x.__inOffsetsPtr(), n + 1).set(graph.inOffsets);
    new Int32Array(buffer, x.__inTargetsPtr(), graph.inTargets.length).set(
      graph.inTargets
    );
    new Float64Array(buffer, x.__inWeightsPtr(), graph.inWeights.length).set(
      graph.inWeights
    );
  } catch (error) {
    return done({
      ok: false,
      error: `Could not load the algorithm: ${describeTrap(error)}`,
    });
  }
  try {
    x.__run(...args);
  } catch (error) {
    return done({
      ok: false,
      error:
        error instanceof AlgorithmAbort
          ? `The algorithm stopped: ${error.message}`
          : describeTrap(error),
    });
  }
  const output = readOutput(x, manifest.output, graph.nodeCount);
  const problem = outputProblem(output, graph.nodeCount);
  return problem
    ? done({ ok: false, error: problem })
    : done({ ok: true, output });
}
