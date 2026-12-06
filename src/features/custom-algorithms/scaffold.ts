/**
 * The AssemblyScript around an algorithm's body. The body (written by a
 * model or a person) is only `function run(...)` plus any helpers it needs;
 * the scaffold before it holds the graph and the outputs, and the scaffold
 * after it is the one entry point the host calls. The body cannot reach
 * anything the scaffold does not offer: the compiled module may import only
 * `env.abort`, which `checkModule` verifies.
 */
import { PARAM_TYPES, type CustomManifest } from "./contract";

/** The API the body can use, as shown to whoever writes it. */
export const SCAFFOLD_API = `
Nodes are numbered 0 .. nodeCount() - 1. Each neighbour list below is in
increasing node order (a node joined by two edges appears twice).
nodeCount(): i32                 number of nodes
edgeCount(): i32                 number of edges (an undirected edge counts once)
isDirected(): bool
outDegree(v: i32): i32           edges leaving v (on an undirected graph: all edges of v)
outNeighbor(v: i32, i: i32): i32 the i-th node v points to, 0 <= i < outDegree(v)
outWeight(v: i32, i: i32): f64   weight of that edge (1.0 for an edge without one)
inDegree(v: i32): i32            edges arriving at v (on an undirected graph: same as outDegree)
inNeighbor(v: i32, i: i32): i32
inWeight(v: i32, i: i32): f64
degree(v: i32): i32              all edges of v ignoring direction
neighbor(v: i32, i: i32): i32    the i-th of those, 0 <= i < degree(v) (out and in merged in node order)
weight(v: i32, i: i32): f64
Each count goes with its own readers: outDegree with outNeighbor/outWeight,
inDegree with inNeighbor/inWeight, degree with neighbor/weight.
Each edge once, numbered 0 .. edgeCount() - 1 (an undirected edge appears once,
with edgeSource(e) <= edgeTarget(e)):
edgeSource(e: i32): i32          the node the edge leaves
edgeTarget(e: i32): i32          the node it arrives at
edgeWeight(e: i32): f64          its weight (1.0 for an edge without one)
edgesByWeight(): Array<i32>      every edge number, lightest first
edgesByWeightDesc(): Array<i32>  every edge number, heaviest first
                                 (both: equal weights by smaller source, then smaller target)
Union-find over the nodes, every node starting in its own set:
setOf(v: i32): i32               the representative of v's set
joinSets(a: i32, b: i32): bool   merges the sets of a and b; false if already one set
random(): f64                    deterministic pseudo-random number in [0, 1)
Output, by the manifest's output kind:
  node-scores: setScore(v: i32, x: f64), score(v: i32): f64 (all start at 0)
  node-labels: setLabel(v: i32, l: i32), label(v: i32): i32 (all start at -1)
  node-list:   addNode(v: i32), listLength(): i32
  value:       setValue(x: f64)
`.trim();

const PRELUDE = `
// ---- NovaGraph scaffold: the graph and the outputs ----
let __n: i32 = 0;
let __m: i32 = 0;
let __directed: bool = false;
let __outOffsets = new StaticArray<i32>(1);
let __outTargets = new StaticArray<i32>(0);
let __outWeights = new StaticArray<f64>(0);
let __inOffsets = new StaticArray<i32>(1);
let __inTargets = new StaticArray<i32>(0);
let __inWeights = new StaticArray<f64>(0);
let __scores = new StaticArray<f64>(0);
let __labels = new StaticArray<i32>(0);
let __list = new StaticArray<i32>(0);
let __listLength: i32 = 0;
let __value: f64 = NaN;
let __seed: u64 = 0x9e3779b97f4a7c15;
let __edgesBuilt: bool = false;
let __edgeFrom = new StaticArray<i32>(0);
let __edgeTo = new StaticArray<i32>(0);
let __edgeW = new StaticArray<f64>(0);
let __sets = new StaticArray<i32>(0);
let __allBuilt: bool = false;
let __allOffsets = new StaticArray<i32>(1);
let __allTargets = new StaticArray<i32>(0);
let __allWeights = new StaticArray<f64>(0);

export function __setup(n: i32, m: i32, outEdges: i32, inEdges: i32, directed: bool, seed: i32): void {
  __n = n;
  __m = m;
  __directed = directed;
  __outOffsets = new StaticArray<i32>(n + 1);
  __outTargets = new StaticArray<i32>(outEdges);
  __outWeights = new StaticArray<f64>(outEdges);
  __inOffsets = new StaticArray<i32>(n + 1);
  __inTargets = new StaticArray<i32>(inEdges);
  __inWeights = new StaticArray<f64>(inEdges);
  __scores = new StaticArray<f64>(n);
  __labels = new StaticArray<i32>(n);
  for (let v = 0; v < n; v++) __labels[v] = -1;
  __list = new StaticArray<i32>(n);
  __sets = new StaticArray<i32>(n);
  for (let v = 0; v < n; v++) __sets[v] = v;
  __seed = (<u64>seed << 32) ^ 0x9e3779b97f4a7c15;
}
export function __outOffsetsPtr(): usize { return changetype<usize>(__outOffsets); }
export function __outTargetsPtr(): usize { return changetype<usize>(__outTargets); }
export function __outWeightsPtr(): usize { return changetype<usize>(__outWeights); }
export function __inOffsetsPtr(): usize { return changetype<usize>(__inOffsets); }
export function __inTargetsPtr(): usize { return changetype<usize>(__inTargets); }
export function __inWeightsPtr(): usize { return changetype<usize>(__inWeights); }
export function __scoresPtr(): usize { return changetype<usize>(__scores); }
export function __labelsPtr(): usize { return changetype<usize>(__labels); }
export function __listPtr(): usize { return changetype<usize>(__list); }
export function __listLen(): i32 { return __listLength; }
export function __getValue(): f64 { return __value; }

function nodeCount(): i32 { return __n; }
function edgeCount(): i32 { return __m; }
function isDirected(): bool { return __directed; }
// Every API function checks its node and index arguments and names itself
// when one is out of range, so the error says which call went wrong.
function __outDeg(v: i32): i32 { return __outOffsets[v + 1] - __outOffsets[v]; }
function __inDeg(v: i32): i32 { return __directed ? __inOffsets[v + 1] - __inOffsets[v] : __outDeg(v); }
function __allDeg(v: i32): i32 { return __directed ? __outDeg(v) + __inDeg(v) : __outDeg(v); }
function __inTarget(v: i32, i: i32): i32 { return __directed ? __inTargets[__inOffsets[v] + i] : __outTargets[__outOffsets[v] + i]; }
function __inWeight(v: i32, i: i32): f64 { return __directed ? __inWeights[__inOffsets[v] + i] : __outWeights[__outOffsets[v] + i]; }
function outDegree(v: i32): i32 { __checkNode(v, "outDegree(v): v"); return __outDeg(v); }
function outNeighbor(v: i32, i: i32): i32 { __checkNode(v, "outNeighbor(v, i): v"); __checkIndex(i, __outDeg(v), "outNeighbor(v, i): i", "outDegree(v)"); return __outTargets[__outOffsets[v] + i]; }
function outWeight(v: i32, i: i32): f64 { __checkNode(v, "outWeight(v, i): v"); __checkIndex(i, __outDeg(v), "outWeight(v, i): i", "outDegree(v)"); return __outWeights[__outOffsets[v] + i]; }
function inDegree(v: i32): i32 { __checkNode(v, "inDegree(v): v"); return __inDeg(v); }
function inNeighbor(v: i32, i: i32): i32 { __checkNode(v, "inNeighbor(v, i): v"); __checkIndex(i, __inDeg(v), "inNeighbor(v, i): i", "inDegree(v)"); return __inTarget(v, i); }
function inWeight(v: i32, i: i32): f64 { __checkNode(v, "inWeight(v, i): v"); __checkIndex(i, __inDeg(v), "inWeight(v, i): i", "inDegree(v)"); return __inWeight(v, i); }
function degree(v: i32): i32 { __checkNode(v, "degree(v): v"); return __allDeg(v); }
// On a directed graph, each node's out- and in-list merged into one list in
// increasing node order (out before in on a tie), built on first use, so
// neighbor() keeps the order every other list has.
function __buildAll(): void {
  if (__allBuilt) return;
  __allBuilt = true;
  __allOffsets = new StaticArray<i32>(__n + 1);
  __allTargets = new StaticArray<i32>(__outOffsets[__n] + __inOffsets[__n]);
  __allWeights = new StaticArray<f64>(__outOffsets[__n] + __inOffsets[__n]);
  let k = 0;
  for (let v = 0; v < __n; v++) {
    __allOffsets[v] = k;
    let a = __outOffsets[v];
    let b = __inOffsets[v];
    const aEnd = __outOffsets[v + 1];
    const bEnd = __inOffsets[v + 1];
    while (a < aEnd || b < bEnd) {
      if (b >= bEnd || (a < aEnd && __outTargets[a] <= __inTargets[b])) {
        __allTargets[k] = __outTargets[a]; __allWeights[k] = __outWeights[a]; a++;
      } else {
        __allTargets[k] = __inTargets[b]; __allWeights[k] = __inWeights[b]; b++;
      }
      k++;
    }
  }
  __allOffsets[__n] = k;
}
function neighbor(v: i32, i: i32): i32 { __checkNode(v, "neighbor(v, i): v"); __checkIndex(i, __allDeg(v), "neighbor(v, i): i", "degree(v)"); if (!__directed) return __outTargets[__outOffsets[v] + i]; __buildAll(); return __allTargets[__allOffsets[v] + i]; }
function weight(v: i32, i: i32): f64 { __checkNode(v, "weight(v, i): v"); __checkIndex(i, __allDeg(v), "weight(v, i): i", "degree(v)"); if (!__directed) return __outWeights[__outOffsets[v] + i]; __buildAll(); return __allWeights[__allOffsets[v] + i]; }
function random(): f64 {
  __seed ^= __seed >> 12; __seed ^= __seed << 25; __seed ^= __seed >> 27;
  return <f64>((__seed * 0x2545f4914f6cdd1d) >> 11) / 9007199254740992.0;
}
// Each edge once, built from the out-lists on first use. An undirected edge
// is listed at both ends: keep it from its smaller end, and a self-loop
// (listed twice at its node) once per pair of entries.
function __buildEdges(): void {
  if (__edgesBuilt) return;
  __edgesBuilt = true;
  __edgeFrom = new StaticArray<i32>(__m);
  __edgeTo = new StaticArray<i32>(__m);
  __edgeW = new StaticArray<f64>(__m);
  let k = 0;
  for (let v = 0; v < __n; v++) {
    let selfOpen = false;
    for (let j = __outOffsets[v]; j < __outOffsets[v + 1]; j++) {
      const u = __outTargets[j];
      if (!__directed) {
        if (u < v) continue;
        if (u == v) { selfOpen = !selfOpen; if (!selfOpen) continue; }
      }
      if (k >= __m) break;
      __edgeFrom[k] = v;
      __edgeTo[k] = u;
      __edgeW[k] = __outWeights[j];
      k++;
    }
  }
}
function edgeSource(e: i32): i32 { __buildEdges(); __checkIndex(e, __m, "edgeSource(e): e", "edgeCount()"); return __edgeFrom[e]; }
function edgeTarget(e: i32): i32 { __buildEdges(); __checkIndex(e, __m, "edgeTarget(e): e", "edgeCount()"); return __edgeTo[e]; }
function edgeWeight(e: i32): f64 { __buildEdges(); __checkIndex(e, __m, "edgeWeight(e): e", "edgeCount()"); return __edgeW[e]; }
function __byEnds(a: i32, b: i32): i32 {
  if (__edgeFrom[a] != __edgeFrom[b]) return __edgeFrom[a] - __edgeFrom[b];
  if (__edgeTo[a] != __edgeTo[b]) return __edgeTo[a] - __edgeTo[b];
  return a - b;
}
function __byWeight(a: i32, b: i32): i32 {
  const wa = __edgeW[a];
  const wb = __edgeW[b];
  return wa < wb ? -1 : wa > wb ? 1 : __byEnds(a, b);
}
function __byWeightDesc(a: i32, b: i32): i32 {
  const wa = __edgeW[a];
  const wb = __edgeW[b];
  return wa > wb ? -1 : wa < wb ? 1 : __byEnds(a, b);
}
function __edgeOrder(): Array<i32> {
  __buildEdges();
  const order = new Array<i32>(__m);
  for (let e = 0; e < __m; e++) order[e] = e;
  return order;
}
function edgesByWeight(): Array<i32> {
  const order = __edgeOrder();
  order.sort(__byWeight);
  return order;
}
function edgesByWeightDesc(): Array<i32> {
  const order = __edgeOrder();
  order.sort(__byWeightDesc);
  return order;
}
function setOf(v: i32): i32 {
  __checkNode(v, "setOf(v): v");
  let r = v;
  while (__sets[r] != r) r = __sets[r];
  let x = v;
  while (__sets[x] != r) { const next = __sets[x]; __sets[x] = r; x = next; }
  return r;
}
function joinSets(a: i32, b: i32): bool {
  __checkNode(a, "joinSets(a, b): a");
  __checkNode(b, "joinSets(a, b): b");
  const ra = setOf(a);
  const rb = setOf(b);
  if (ra == rb) return false;
  __sets[ra] = rb;
  return true;
}
function setScore(v: i32, x: f64): void { __checkNode(v, "setScore(v, x): v"); __scores[v] = x; }
function score(v: i32): f64 { __checkNode(v, "score(v): v"); return __scores[v]; }
function setLabel(v: i32, l: i32): void { __checkNode(v, "setLabel(v, l): v"); __labels[v] = l; }
function label(v: i32): i32 { __checkNode(v, "label(v): v"); return __labels[v]; }
function addNode(v: i32): void {
  __checkNode(v, "addNode(v): v");
  if (__listLength >= __n) throw new Error("addNode(v): the list already holds nodeCount() nodes, so a node is added more than once");
  __list[__listLength] = v;
  __listLength++;
}
function listLength(): i32 { return __listLength; }
function setValue(x: f64): void { __value = x; }
function __checkNode(v: i32, what: string): void {
  if (v < 0 || v >= __n) throw new Error(what + " = " + v.toString() + " is not a node: nodes are 0 .. nodeCount() - 1 = " + (__n - 1).toString());
}
function __checkIndex(i: i32, size: i32, what: string, count: string): void {
  if (i >= 0 && i < size) return;
  throw new Error(
    size == 0
      ? what + " = " + i.toString() + ", but " + count + " = 0: there is none to read"
      : what + " = " + i.toString() + " is outside 0 .. " + count + " - 1 = " + (size - 1).toString()
  );
}
// ---- the algorithm ----
`.trimStart();

/** Lines of scaffold before the body, so errors can point into the body. */
export const PRELUDE_LINES = PRELUDE.split("\n").length - 1;

/** `run`'s parameter list for a manifest: `(damping: f64, start: i32)`. */
export function runSignature(manifest: CustomManifest): string {
  return `(${manifest.params.map((p) => `${p.key}: ${PARAM_TYPES[p.type]}`).join(", ")})`;
}

function entryPoint(manifest: CustomManifest): string {
  const params = manifest.params
    .map((p, i) => `p${i}: ${PARAM_TYPES[p.type]}`)
    .join(", ");
  const args = manifest.params.map((_, i) => `p${i}`).join(", ");
  return `\n// ---- NovaGraph scaffold: entry point ----\nexport function __run(${params}): void { run(${args}); }\n`;
}

export function buildSource(manifest: CustomManifest, body: string): string {
  return `${PRELUDE}${body.replace(/\s+$/, "")}\n${entryPoint(manifest)}`;
}

/** Where a line of the full source is: in the body (1-based) or in the scaffold. */
export function bodyLine(
  line: number,
  body: string
):
  | { inBody: true; line: number }
  | { inBody: false; part: "prelude" | "entry" } {
  const bodyLines = body.replace(/\s+$/, "").split("\n").length;
  if (line <= PRELUDE_LINES) return { inBody: false, part: "prelude" };
  if (line > PRELUDE_LINES + bodyLines) return { inBody: false, part: "entry" };
  return { inBody: true, line: line - PRELUDE_LINES };
}

export const MAX_BODY_CHARS = 20_000;

const FORBIDDEN: [RegExp, string][] = [
  [
    /@external\b|\bdeclare\b/,
    "Declaring outside functions is not allowed: use only the API.",
  ],
  [/\bimport\b/, "Imports are not allowed: use only the API."],
  [
    /\bexport\b/,
    "Do not export anything: write `function run`, the scaffold exports it.",
  ],
  [
    /\b(?:load|store|changetype)\s*</,
    "Raw memory access is not allowed: use the API and arrays.",
  ],
  [
    /\bmemory\s*\./,
    "Raw memory access is not allowed: use the API and arrays.",
  ],
  [/\b__\w+/, "Names starting with __ belong to the scaffold."],
  [/\bMath\.random\b/, "Math.random is not available: use random()."],
  [/\b(?:trace|console)\s*[.(]/, "Logging is not available."],
];

/**
 * The function each output kind is written with. A draft that never calls
 * it can only give an empty result; one such draft was handed over when the
 * model sent it back unchanged after the sample doubt (HITS, 2026-11-24).
 */
const OUTPUT_WRITER: Record<string, string> = {
  "node-scores": "setScore",
  "node-labels": "setLabel",
  "node-list": "addNode",
  value: "setValue",
};

/**
 * A draft that runs but never calls its output's writer. Checked after the
 * sample run, so compile errors are reported first, and never handed over
 * on the model's word: an empty result is not a matter of judgement.
 */
export function missingOutputCall(
  manifest: CustomManifest,
  body: string
): string | null {
  const writer = OUTPUT_WRITER[manifest.output];
  const code = blankCommentsAndStrings(body);
  if (!writer || new RegExp(`\\b${writer}\\s*\\(`).test(code)) return null;
  return `The code never calls ${writer}, so its result is always empty: a ${manifest.output} algorithm gives its result with ${writer}(…).`;
}
/**
 * Problems found in a body before compiling, each in words that say what to
 * change. Comments are ignored, so a forbidden word in a comment is fine.
 */
export function bodyProblems(manifest: CustomManifest, body: string): string[] {
  const problems: string[] = [];
  if (body.length > MAX_BODY_CHARS) {
    problems.push(`The code is longer than ${MAX_BODY_CHARS} characters.`);
  }
  const code = body
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
  for (const [pattern, message] of FORBIDDEN) {
    if (pattern.test(code) && !problems.includes(message))
      problems.push(message);
  }
  if (!/\bfunction\s+run\s*\(/.test(code)) {
    problems.push(
      `Define the algorithm as \`function run${runSignature(manifest)}: void\`.`
    );
  }
  problems.push(...edgeViewProblems(body));
  problems.push(...shadowProblems(body));
  problems.push(...sizedTypeProblems(body));
  problems.push(...nestedFunctionProblems(body));
  return problems;
}

/**
 * A function declared inside another one. AssemblyScript has no closures,
 * and when the inner function uses the outer one's variables the compiler
 * does not report an error but crashes (process.exit in Node, a failed
 * worker in the browser), so the model never learns what to change.
 * qwen3.5 9B (2026-11-23) wrote `function bfs()` inside `run` for maximum
 * flow. Named after the line, with the fix.
 */
export function nestedFunctionProblems(body: string): string[] {
  const code = blankCommentsAndStrings(body);
  const lineOf = (index: number) => code.slice(0, index).split("\n").length;
  const problems: string[] = [];
  let depth = 0;
  const declaration = /\bfunction\s+([A-Za-z_]\w*)?/y;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    else if (depth > 0 && c === "f" && !/\w/.test(code[i - 1] ?? "")) {
      declaration.lastIndex = i;
      const m = declaration.exec(code);
      if (!m) continue;
      const name = m[1] ?? "(anonymous)";
      problems.push(
        `Line ${lineOf(i)}: function ${name} is declared inside another function. AssemblyScript has no closures, and the compiler crashes on this instead of reporting it. Move ${name} to the top level, next to run, and pass it the values it uses as parameters (or keep them in module-level let variables).`
      );
      i = declaration.lastIndex - 1;
    }
  }
  return problems;
}

/**
 * An array size written into a type annotation: `let x: StaticArray<f64>(n)
 * = …`. The compiler only says "TS1012 Unexpected token", which qwen3.5 9B
 * did not connect to the size through three repairs (2026-11-23).
 */
export function sizedTypeProblems(body: string): string[] {
  const code = blankCommentsAndStrings(body);
  const lineOf = (index: number) => code.slice(0, index).split("\n").length;
  const problems: string[] = [];
  for (const m of code.matchAll(
    /\b(?:let|const|var)\s+([A-Za-z_]\w*)\s*:\s*((?:Static)?Array<[^<>()]*>)\s*\(/g
  )) {
    const [, name, type] = m;
    problems.push(
      `Line ${lineOf(m.index)}: "${name}: ${type}(…)" puts the size in the type, which does not compile. A type has no size: write "let ${name} = new ${type}(n);" (or "let ${name}: ${type} = new ${type}(n);").`
    );
  }
  return problems;
}

/** Functions the API offers, read from SCAFFOLD_API so the two cannot drift. */
export const API_FUNCTIONS = new Set(
  [...SCAFFOLD_API.matchAll(/\b([a-z][A-Za-z0-9]*)\(/g)].map((m) => m[1])
);

/**
 * A variable or parameter named after an API function: `let label = new
 * StaticArray<i32>(n)` hides label(), and every later `label(v)` fails with
 * "Cannot invoke an expression whose type lacks a call signature", which
 * small models do not trace back to the name (qwen3.5 9B repeated it through
 * six repairs, 2026-11-23).
 */
export function shadowProblems(body: string): string[] {
  const code = blankCommentsAndStrings(body);
  const lineOf = (index: number) => code.slice(0, index).split("\n").length;
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const m of code.matchAll(
    /\b(?:let|const|var)\s+([A-Za-z_]\w*)|[(,]\s*([A-Za-z_]\w*)\s*:\s*[A-Za-z]/g
  )) {
    const name = m[1] ?? m[2];
    if (!API_FUNCTIONS.has(name) || seen.has(name)) continue;
    seen.add(name);
    const rename = name.endsWith("s") ? `${name}Value` : `${name}s`;
    problems.push(
      `Line ${lineOf(m.index)}: "${name}" is the name of the API function ${name}(), and a variable or parameter with that name hides it, so calls like ${name}(…) no longer compile. Rename it, for example to "${rename}".`
    );
  }
  return problems;
}

type EdgeView = "in" | "out" | "all";

const COUNT_VIEW: Record<string, EdgeView> = {
  inDegree: "in",
  outDegree: "out",
  degree: "all",
};
const READ_VIEW: Record<string, EdgeView> = {
  inNeighbor: "in",
  inWeight: "in",
  outNeighbor: "out",
  outWeight: "out",
  neighbor: "all",
  weight: "all",
};
const MATCHING: Record<EdgeView, string> = {
  in: "inNeighbor(v, i) and inWeight(v, i)",
  out: "outNeighbor(v, i) and outWeight(v, i)",
  all: "neighbor(v, i) and weight(v, i)",
};

const COMMENT_OR_STRING =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;

/** Applies `rewrite` to the code between comments and strings only. */
function rewriteCode(body: string, rewrite: (code: string) => string): string {
  let out = "";
  let last = 0;
  for (const m of body.matchAll(COMMENT_OR_STRING)) {
    out += rewrite(body.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + rewrite(body.slice(last));
}

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Mistakes with exactly one right fix, made without a repair round (each
 * round is a whole new draft from a small model, which often brings new
 * errors). Between two runs (2026-11-23, qwen3.5 4B/9B, 36 questions) a
 * variable named after an API function was the first problem of 14
 * questions and took 20 repair rounds.
 *
 * - A variable or parameter named after an API function is renamed
 *   everywhere it is not called: an API function is only ever called, so
 *   every other use of the name means the variable.
 * - `let x: StaticArray<f64>(n)` becomes `let x = new StaticArray<f64>(n)`
 *   (with an initializer after it, only the size is dropped).
 *
 * Returns the code and a sentence per fix, for the user and the trace.
 */
export function rewriteBody(body: string): { code: string; fixes: string[] } {
  const fixes: string[] = [];
  let code = body;
  const blank = blankCommentsAndStrings(code);
  const declared = new Set<string>();
  for (const m of blank.matchAll(
    /\b(?:let|const|var)\s+([A-Za-z_]\w*)|[(,]\s*([A-Za-z_]\w*)\s*:\s*[A-Za-z]/g
  )) {
    const name = m[1] ?? m[2];
    if (API_FUNCTIONS.has(name)) declared.add(name);
  }
  for (const name of declared) {
    let renamed = `${name}_`;
    for (let n = 2; new RegExp(`\\b${renamed}\\b`).test(code); n++) {
      renamed = `${name}_${n}`;
    }
    const use = new RegExp(
      `(?<![\\w$.])${escapeRegExp(name)}(?![\\w$])(?!\\s*\\()`,
      "g"
    );
    code = rewriteCode(code, (part) => part.replace(use, renamed));
    fixes.push(
      `Renamed the variable "${name}" to "${renamed}": the name hid the API function ${name}().`
    );
  }
  const sized =
    /\b(let|const|var)\s+([A-Za-z_]\w*)\s*:\s*((?:Static)?Array<[^<>()]*>)\s*\(([^()]*)\)(\s*=)?/g;
  code = rewriteCode(code, (part) =>
    part.replace(sized, (_, kind, name, type, size, assigned) => {
      const fixed = assigned
        ? `${kind} ${name}: ${type} =`
        : `${kind} ${name} = new ${type}(${size})`;
      fixes.push(
        `Wrote "${fixed.replace(/\s*=$/, " = …")}" for "${kind} ${name}: ${type}(${size})": a type has no size.`
      );
      return fixed;
    })
  );
  const bracketSize =
    /\b(let|const|var)\s+([A-Za-z_]\w*)\s*:\s*(StaticArray<[^<>()\r\n]*>)\s*\[[^[\]\r\n]+\](?=\s*=\s*new\s+\3\s*\()/g;
  code = rewriteCode(code, (part) =>
    part.replace(bracketSize, (_, kind, name, type) => {
      fixes.push(
        `Removed the size from the type of "${name}"; its StaticArray constructor sets the size.`
      );
      return `${kind} ${name}: ${type}`;
    })
  );
  return { code, fixes };
}

/** Top-level functions other than run, by a scan of brace depth. */
function topLevelHelpers(body: string): string[] {
  const code = blankCommentsAndStrings(body);
  const names: string[] = [];
  let depth = 0;
  const declaration = /\bfunction\s+([A-Za-z_]\w*)/y;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === "{") depth++;
    else if (c === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0 && c === "f" && !/\w/.test(code[i - 1] ?? "")) {
      declaration.lastIndex = i;
      const m = declaration.exec(code);
      if (m && m[1] !== "run") names.push(m[1]);
    }
  }
  return names;
}

/**
 * The draft with what can be fixed without a repair round fixed. Helpers
 * inside run are lifted out; top-level helpers that use run's variables
 * get them as module-level variables. When nested helpers stay and the
 * code does not even parse, `syntax` holds the syntax error: the nested
 * check counts braces, so its message would be the wrong one to send.
 */
export async function rewriteDraftBody(
  body: string
): Promise<{ code: string; fixes: string[]; syntax?: string }> {
  const rewritten = rewriteBody(body);
  const nested = nestedFunctionProblems(rewritten.code).length > 0;
  const topLevel = topLevelHelpers(rewritten.code).length > 0;
  if (rewritten.code.length > MAX_BODY_CHARS || (!nested && !topLevel)) {
    return rewritten;
  }
  try {
    const { liftNestedFunctions, liftTopLevelCaptures, syntaxProblem } =
      await import("./lift-functions");
    const lifted =
      (topLevel ? liftTopLevelCaptures(rewritten.code) : null) ??
      (nested ? liftNestedFunctions(rewritten.code) : null);
    if (lifted && !nestedFunctionProblems(lifted.code).length) {
      return {
        code: lifted.code,
        fixes: [...rewritten.fixes, ...lifted.fixes],
      };
    }
    const syntax = nested ? syntaxProblem(rewritten.code) : null;
    if (syntax) return { ...rewritten, syntax };
  } catch {
    // The regular source check still gives the model a repair diagnostic.
  }
  return rewritten;
}

/** The body with comments and strings blanked out, line breaks kept. */
function blankCommentsAndStrings(body: string): string {
  return body.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g,
    (text) => text.replace(/[^\n]/g, " ")
  );
}

/** The index just past the bracket that closes the one at `open`. */
function closingIndex(code: string, open: number): number {
  const [left, right] = code[open] === "(" ? ["(", ")"] : ["{", "}"];
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === left) depth++;
    else if (code[i] === right && --depth === 0) return i + 1;
  }
  return code.length;
}

/**
 * A loop that counts one kind of edge but reads another: `for (i <
 * inDegree(v))` with `weight(v, i)` adds out-edge weights, and only on a
 * directed graph, so the sample run cannot catch it. Each count function
 * has its own readers. `degree` merges out- and in-edges in node order, so
 * `neighbor`/`weight` under `outDegree` reads edges of either direction.
 */
export function edgeViewProblems(body: string): string[] {
  const code = blankCommentsAndStrings(body);
  const lineOf = (index: number) => code.slice(0, index).split("\n").length;

  // Variables holding a count: `const d = inDegree(v);`
  const counted = new Map<string, EdgeView>();
  for (const m of code.matchAll(
    /\b(?:const|let|var)\s+(\w+)\s*(?::\s*i32\s*)?=\s*(inDegree|outDegree|degree)\s*\(/g
  )) {
    counted.set(m[1], COUNT_VIEW[m[2]]);
  }

  type Loop = {
    index: string;
    view: EdgeView | null;
    start: number;
    end: number;
  };
  const loops: Loop[] = [];
  for (const m of code.matchAll(/\bfor\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const headerEnd = closingIndex(code, open);
    const header =
      /^\(\s*(?:let|var|const)?\s*(\w+)\s*(?::\s*i32\s*)?=[^;]*;\s*(\w+)\s*<=?\s*([^;]+);/.exec(
        code.slice(open, headerEnd)
      );
    let bodyStart = headerEnd;
    while (/\s/.test(code[bodyStart] ?? "")) bodyStart++;
    const end =
      code[bodyStart] === "{"
        ? closingIndex(code, bodyStart)
        : code.indexOf(";", bodyStart) + 1 || code.length;
    if (!header || header[2] !== header[1]) {
      loops.push({ index: "", view: null, start: headerEnd, end });
      continue;
    }
    const bound = header[3];
    const calls = new Set(
      [...bound.matchAll(/\b(inDegree|outDegree|degree)\s*\(/g)].map(
        (c) => COUNT_VIEW[c[1]]
      )
    );
    const view =
      calls.size === 1
        ? [...calls][0]
        : calls.size === 0
          ? (counted.get(bound.trim()) ?? null)
          : null;
    loops.push({ index: header[1], view, start: headerEnd, end });
  }

  const problems: string[] = [];
  for (const loop of loops) {
    if (!loop.view) continue;
    // Inner loops that reuse the index name have their own count.
    const shadowed = loops.filter(
      (other) =>
        other !== loop &&
        other.index === loop.index &&
        other.start > loop.start &&
        other.end <= loop.end
    );
    const reads = new RegExp(
      `\\b(inNeighbor|inWeight|outNeighbor|outWeight|neighbor|weight)\\s*\\(\\s*[^,()]+,\\s*${loop.index}\\s*\\)`,
      "g"
    );
    for (const read of code.slice(loop.start, loop.end).matchAll(reads)) {
      const at = loop.start + read.index;
      if (shadowed.some((other) => at >= other.start && at < other.end)) {
        continue;
      }
      const readView = READ_VIEW[read[1]];
      if (readView === loop.view) continue;
      // degree(v) = outDegree(v) + inDegree(v): a loop over it that splits
      // on outDegree(v) and reads the first part with the out-edge readers
      // (the rest with the in-edge readers) visits every edge once, which
      // is right. qwen3.5 9B wrote exactly this for coreness (2026-11-23)
      // and was sent back three times.
      if (
        loop.view === "all" &&
        readView === "out" &&
        /\boutDegree\s*\(/.test(code.slice(loop.start, loop.end))
      ) {
        continue;
      }
      const count = Object.keys(COUNT_VIEW).find(
        (name) => COUNT_VIEW[name] === loop.view
      );
      problems.push(
        `Line ${lineOf(at)}: the loop over ${loop.index} counts ${count}(v) but reads ${read[1]}(…, ${loop.index}), which lists other edges. With ${count}(v) use ${MATCHING[loop.view]}.`
      );
    }
  }
  return problems;
}
