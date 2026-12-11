import type { CustomManifest } from "./contract";
import type { CustomOutput } from "./execute";
import { buildCsrGraph, type CsrGraph } from "./graph-input";

/*
 * Checks of a draft's sample output against what its task says, for tasks
 * any graph tool is asked for (a path between two nodes, a probability
 * distribution). Each is general: no check, wording or hint here is taken
 * from an evaluation question (rules v22 removed a core-number check and a
 * probability phrase that were).
 */

type PathExpectation = {
  kind: "path";
  source: number;
  target: number;
  fewestHops: boolean;
};

type SampleExpectation = PathExpectation | { kind: "probability-distribution" };

const FULL_PATH = /\bpath\b/i;
const PATH_RESTRICTIONS =
  /\b(?:via|visiting|excluding|exclude|avoiding|avoid|intermediate|without|within|at most|at least|exactly)\b/i;
const SOURCE = /^(?:source|start|from|origin)(?:_?node)?$/i;
const TARGET = /^(?:target|end|to|destination)(?:_?node)?$/i;
const PROBABILITY_DISTRIBUTION =
  /\b(?:stationary distribution|long[- ]run distribution|normalized probabilities|probabilities (?:must )?sum to (?:1|one)|probability distribution (?:over|across) (?:the |all )?(?:nodes|vertices))\b/i;
export function sampleExpectation(
  task: string,
  manifest: CustomManifest,
  args: readonly number[],
  graph: Pick<CsrGraph, "nodeCount" | "directed">
): SampleExpectation | null {
  if (
    manifest.output === "node-scores" &&
    PROBABILITY_DISTRIBUTION.test(task) &&
    !/\bpercent(?:age|ages)?\b|%\s*of\b/i.test(task)
  ) {
    return { kind: "probability-distribution" };
  }
  if (
    manifest.output !== "node-list" ||
    !FULL_PATH.test(task) ||
    PATH_RESTRICTIONS.test(task) ||
    /\b(?:all|multiple)\b[^.!?]{0,30}\bpaths\b/i.test(task)
  )
    return null;
  const nodeParams = manifest.params
    .map((param, index) => ({ ...param, index }))
    .filter((param) => param.type === "node");
  const from = nodeParams.find((param) => SOURCE.test(param.key));
  const to = nodeParams.find((param) => TARGET.test(param.key));
  const explicit =
    /\bfrom\s+(?:node\s+)?(\d+)\s+to\s+(?:node\s+)?(\d+)\b/i.exec(task);
  const [source, target] =
    nodeParams.length === 2 && from && to
      ? [args[from.index], args[to.index]]
      : nodeParams.length === 0 && explicit
        ? [Number(explicit[1]), Number(explicit[2])]
        : [-1, -1];

  if (
    ![source, target].every(
      (v) => Number.isInteger(v) && v >= 0 && v < graph.nodeCount
    )
  )
    return null;
  return {
    kind: "path",
    source,
    target,
    fewestHops:
      /\b(?:fewest[- ]hops|minimum (?:number of )?hops|unweighted shortest)\b/i.test(
        task
      ),
  };
}

function hasEdge(graph: CsrGraph, from: number, to: number) {
  return graph.outTargets
    .subarray(graph.outOffsets[from], graph.outOffsets[from + 1])
    .includes(to);
}

function shortestHops(graph: CsrGraph, source: number, target: number): number {
  const distance = new Int32Array(graph.nodeCount).fill(-1);
  distance[source] = 0;
  const queue = [source];
  for (let head = 0; head < queue.length; head++) {
    const from = queue[head];
    if (from === target) return distance[from];
    for (
      let at = graph.outOffsets[from];
      at < graph.outOffsets[from + 1];
      at++
    ) {
      const to = graph.outTargets[at];
      if (distance[to] !== -1) continue;
      distance[to] = distance[from] + 1;
      queue.push(to);
    }
  }
  return -1;
}

/** The ordinary sample's isolated node may be the requested endpoint. */
export function reachablePathSample(
  graph: CsrGraph,
  expected: SampleExpectation,
  weighted: boolean
) {
  if (
    expected.kind !== "path" ||
    shortestHops(graph, expected.source, expected.target) >= 0
  )
    return null;
  const { source, target } = expected;
  const via = Array.from({ length: graph.nodeCount }, (_, v) => v).find(
    (v) => v !== source && v !== target
  );
  if (via === undefined) return null;
  const arrow = graph.directed ? "->" : "-";
  return {
    graph: buildCsrGraph({
      nodes: graph.nodeCount,
      src: Int32Array.of(source, via),
      dst: Int32Array.of(via, target),
      directed: graph.directed,
      weight: weighted ? Float64Array.of(1, 1) : undefined,
    }),
    edges: `${source}${arrow}${via}, ${via}${arrow}${target}${weighted ? " (both weight 1)" : ""}`,
  };
}

export function sampleResultProblem(
  expected: SampleExpectation,
  graph: CsrGraph,
  output: CustomOutput
): string | null {
  if (expected.kind === "probability-distribution") {
    if (output.kind !== "node-scores")
      return "Expected a probability per node.";
    if (output.scores.some((v) => !Number.isFinite(v) || v < 0))
      return "Expected finite, non-negative probabilities for all nodes.";
    const total = output.scores.reduce((sum, v) => sum + v, 0);
    return Math.abs(total - 1) <= 1e-6
      ? null
      : `The node probabilities sum to ${total}, expected 1.`;
  }
  if (output.kind !== "node-list") return "Expected a list of path nodes.";
  const { source, target } = expected;
  const nodes = output.nodes;
  if (nodes.length === 0) {
    return shortestHops(graph, source, target) < 0
      ? null
      : `Returned an empty list, but a path exists from ${source} to ${target}.`;
  }
  const received = `Returned [${Array.from(nodes).join(", ")}].`;
  if (nodes[0] !== source || nodes[nodes.length - 1] !== target) {
    return `Expected the path to start at ${source} and end at ${target}. ${received} Predecessor traversal produces the path in reverse order.`;
  }
  for (let i = 1; i < nodes.length; i++) {
    const from = nodes[i - 1],
      to = nodes[i];
    if (!hasEdge(graph, from, to))
      return `No ${graph.directed ? "directed " : ""}edge from ${from} to ${to}. ${received}`;
  }
  if (expected.fewestHops) {
    const hops = shortestHops(graph, source, target);
    if (nodes.length - 1 !== hops)
      return `Expected the minimum of ${hops} hops from ${source} to ${target}. ${received}`;
  }
  return null;
}
