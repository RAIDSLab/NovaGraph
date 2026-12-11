/**
 * One complete worked algorithm per output kind, for the rules the model
 * reads before writing code. Each teaches a pattern small models got wrong
 * (2026-11-22, qwen3.5 4B/9B): iterating with two buffers, updating in
 * rounds from a snapshot, following parents back to build a path, and
 * visiting each edge once with the scaffold's edge list and union-find.
 * None of them is an evaluation question or a close variant of one (rules
 * v22 replaced a fewest-hops path that was an evaluation question, and a
 * lightest-first spanning forest that mirrored the heaviest-first matching
 * one). Every example must compile and give a plausible output on the
 * sample graph; the evaluation checks that.
 */
import type { OutputKind } from "./contract";

export type AlgorithmExample = {
  output: OutputKind;
  /** What the example computes and which params it takes. */
  title: string;
  /** Params as `run` takes them, for tests: [key, type, default]. */
  params: {
    key: string;
    type: "number" | "integer" | "node";
    default: number;
  }[];
  code: string;
};

export const ALGORITHM_EXAMPLES: Record<OutputKind, AlgorithmExample> = {
  "node-scores": {
    output: "node-scores",
    title:
      "`node-scores`, two params (`source` a node, `steps` an integer). Heat spreading for `steps` rounds from `source`: each round every node keeps half its heat and splits the other half evenly among its out-neighbours; a node without out-neighbours keeps all of it. Compute each round into a second array from the first, then swap them; never update the array you are reading.",
    params: [
      { key: "source", type: "node", default: 0 },
      { key: "steps", type: "integer", default: 10 },
    ],
    code: `
function run(source: i32, steps: i32): void {
  const n = nodeCount();
  let heat = new StaticArray<f64>(n);
  let next = new StaticArray<f64>(n);
  heat[source] = 1.0;
  for (let s = 0; s < steps; s++) {
    for (let v = 0; v < n; v++) next[v] = 0.0;
    for (let v = 0; v < n; v++) {
      const d = outDegree(v);
      if (d == 0) {
        next[v] += heat[v];
        continue;
      }
      next[v] += 0.5 * heat[v];
      const share = (0.5 * heat[v]) / <f64>d;
      for (let i = 0; i < d; i++) next[outNeighbor(v, i)] += share;
    }
    const t = heat;
    heat = next;
    next = t;
  }
  for (let v = 0; v < n; v++) setScore(v, heat[v]);
}`,
  },
  "node-labels": {
    output: "node-labels",
    title:
      "`node-labels`, one param (`source`, a node). The round in which each node is first reached when spreading from `source` along edge directions, one hop per round; nodes never reached keep -1. Each round reads a snapshot taken before it (one array made before the loop and refilled each round), so a node reached in this round does not pass it on until the next one, and the loop stops when a round changes nothing.",
    params: [{ key: "source", type: "node", default: 0 }],
    code: `
function run(source: i32): void {
  const n = nodeCount();
  const before = new StaticArray<bool>(n);
  setLabel(source, 0);
  let round = 0;
  let changed = true;
  while (changed) {
    changed = false;
    round++;
    for (let v = 0; v < n; v++) before[v] = label(v) >= 0;
    for (let v = 0; v < n; v++) {
      if (before[v]) continue;
      for (let i = 0; i < inDegree(v); i++) {
        if (before[inNeighbor(v, i)]) {
          setLabel(v, round);
          changed = true;
          break;
        }
      }
    }
  }
}`,
  },
  "node-list": {
    output: "node-list",
    title:
      "`node-list`, two params (`source` and `target`, nodes). The widest path from `source` to `target` along edge directions: the path whose lightest edge is as heavy as possible. Settle one node at a time, always the unsettled node with the widest path found so far, and remember each node's parent; then walk back from the target and add the nodes from the start. Add nothing when the target cannot be reached.",
    params: [
      { key: "source", type: "node", default: 0 },
      { key: "target", type: "node", default: 4 },
    ],
    code: `
function run(source: i32, target: i32): void {
  const n = nodeCount();
  const width = new StaticArray<f64>(n);
  const parent = new StaticArray<i32>(n);
  const done = new StaticArray<bool>(n);
  for (let v = 0; v < n; v++) {
    width[v] = -1.0;
    parent[v] = -1;
  }
  width[source] = Infinity;
  for (let round = 0; round < n; round++) {
    let v = -1;
    for (let u = 0; u < n; u++) {
      if (!done[u] && width[u] >= 0.0 && (v == -1 || width[u] > width[v])) v = u;
    }
    if (v == -1 || v == target) break;
    done[v] = true;
    for (let i = 0; i < outDegree(v); i++) {
      const u = outNeighbor(v, i);
      const b = Math.min(width[v], outWeight(v, i));
      if (!done[u] && b > width[u]) {
        width[u] = b;
        parent[u] = v;
      }
    }
  }
  if (width[target] < 0.0) return;
  const path = new Array<i32>();
  let w = target;
  while (w != source) {
    path.push(w);
    w = parent[w];
  }
  path.push(source);
  for (let i = path.length - 1; i >= 0; i--) addNode(path[i]);
}`,
  },
  value: {
    output: "value",
    title:
      "`value`, no params. The number of edges that close a cycle, ignoring direction: go through the edge list once and count each edge whose two ends `joinSets` reports as already in one set. The edge list has each edge once, also on an undirected graph.",
    params: [],
    code: `
function run(): void {
  let closing = 0;
  for (let e = 0; e < edgeCount(); e++) {
    if (!joinSets(edgeSource(e), edgeTarget(e))) closing++;
  }
  setValue(<f64>closing);
}`,
  },
};

const ORDER: OutputKind[] = [
  "node-scores",
  "node-labels",
  "node-list",
  "value",
];

const render = (example: AlgorithmExample) =>
  `${example.title}\n\n\`\`\`\n${example.code.trim()}\n\`\`\``;

/**
 * The examples section: only the one for `output` when the kind is already
 * decided (shorter prompts for small models), else all four.
 */
export function examplesFor(output?: OutputKind): string {
  if (output) {
    return `A complete algorithm with the same output kind as yours:\n\n${render(ALGORITHM_EXAMPLES[output])}`;
  }
  return `One complete algorithm per output kind:\n\n${ORDER.map((kind) => render(ALGORITHM_EXAMPLES[kind])).join("\n\n")}`;
}
