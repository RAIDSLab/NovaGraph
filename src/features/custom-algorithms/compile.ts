/**
 * AssemblyScript to wasm, in memory. Runs in the compile worker in the
 * browser and directly in Node for tests; the compiler (about 3 MB gzipped)
 * is loaded on first use only.
 */
import { MAX_MEMORY_PAGES, type CustomManifest } from "./contract";

export { MAX_MEMORY_PAGES };
import {
  SCAFFOLD_API,
  bodyLine,
  bodyProblems,
  buildSource,
  runSignature,
} from "./scaffold";

export type Diagnostic = {
  code: string;
  message: string;
  /** 1-based line and column in the body, or null when the problem is in the scaffold. */
  line: number | null;
  column: number | null;
  /** The body line the problem is on, trimmed, so a repair can find it. */
  source?: string;
};

export type CompileResult =
  | { ok: true; wasm: Uint8Array; ms: number }
  | {
      ok: false;
      stage: "check" | "compile" | "module";
      diagnostics: Diagnostic[];
      ms: number;
    };

const ERROR_BLOCK =
  /ERROR (\w+): ([^\n]*)[\s\S]*?└─ in input\.ts\((\d+),(\d+)\)/g;

/** Compiler errors with their positions moved from the full source into the body. */
/** Functions the scaffold defines; a local variable with one of these names hides it. */
const API_NAMES = new Set([
  "nodeCount",
  "edgeCount",
  "isDirected",
  "outDegree",
  "outNeighbor",
  "outWeight",
  "inDegree",
  "inNeighbor",
  "inWeight",
  "degree",
  "neighbor",
  "weight",
  "random",
  "edgeSource",
  "edgeTarget",
  "edgeWeight",
  "edgesByWeight",
  "edgesByWeightDesc",
  "setOf",
  "joinSets",
  "setScore",
  "score",
  "setLabel",
  "label",
  "addNode",
  "listLength",
  "setValue",
]);

/**
 * A compiler message in the words the author used: AssemblyScript's internal
 * names (`input/run~neighbor`) become plain names, and the messages that
 * mislead most get their likely cause.
 */
export function explainMessage(code: string, message: string): string {
  const plain = message.replace(/'(?:[\w~/.]*[/~])?([A-Za-z_]\w*)'/g, "'$1'");
  const hidden = /^Variable '(\w+)' used before its declaration/.exec(plain);
  if (code === "TS2448" && hidden && API_NAMES.has(hidden[1])) {
    return `${plain} Likely cause: a local variable is named ${hidden[1]}, which hides the API function ${hidden[1]}(); give the variable another name.`;
  }
  if (code === "AS200" && /'f64' to 'i32'/.test(plain)) {
    return `${plain} Likely cause: a variable started as an integer (let x = 0) and later got a fractional value; write 0.0, or convert with <i32>.`;
  }
  if (
    code === "TS2322" &&
    /StaticArray/.test(plain) &&
    /Array/.test(plain.replace(/StaticArray/g, ""))
  ) {
    return `${plain} StaticArray<T> and Array<T> are different types: use the same one for the variable and the value.`;
  }
  return plain;
}

/**
 * A fix for the line an error is on, for constructs small models used and
 * then did not repair from the bare message (qwen3.5 4B/9B, 2026-11-23):
 * object types, a cast written around a value in angle brackets, an array
 * of arrays made as an array of numbers, a closure, an undeclared name.
 * Each says what to write instead, with a short example that compiles.
 */
export function lineHint(
  code: string,
  message: string,
  source: string
): string {
  // Syntax AssemblyScript does not have, read from the line itself.
  if (/\?\?/.test(source)) {
    return " AssemblyScript has no ?? operator: for a Map write m.has(k) ? m.get(k) : 0, and give other variables a value where they are declared.";
  }
  if (
    /\b(?:i32|i64|u32|f32|f64|bool)\s*\|\s*null\b|\bnull\s*\|\s*(?:i32|i64|u32|f32|f64|bool)\b/.test(
      source
    )
  ) {
    return ' A number cannot be null and there are no union types: use a value the task never produces, such as -1, for "none".';
  }
  if (code === "AS200" && /\bi32\s*=\s*Infinity\b/.test(source)) {
    return " Infinity is a floating-point sentinel. Use -1 or i32.MAX_VALUE, whichever cannot be a valid value in this task.";
  }
  if (code === "TS2349" && /\.\s*size\s*\(/.test(source)) {
    return " Set and Map have a size property, not a method: use collection.size.";
  }
  if (/^TS1/.test(code) && /:\s*\[[^\]\n]+,[^\]\n]+\]/.test(source)) {
    return " Tuple types like [i32, i32] are not supported. Return a typed array or keep the values in separate variables.";
  }
  if (/^TS1/.test(code) && /\b(?:const|let|var)\s*[\[{]/.test(source)) {
    return " Destructuring is not supported. Bind the array first, then read its elements by index.";
  }
  if (/^TS1/.test(code) && /:\s*\{|<\s*\{/.test(source)) {
    return " AssemblyScript has no object types like { a: i32, b: f64 }: keep each field in its own array (new StaticArray<i32>(n), new StaticArray<f64>(n)) indexed the same way, or declare a class with typed fields.";
  }
  if (/<\s*(?:i32|i64|u32|f32|f64|bool)\s*>\s*</.test(source)) {
    return " A cast is written before a value, without more brackets: <i32>parts[0], not <i32><parts[0]>.";
  }
  if (code === "TS2322" && /Array<[^']*Array</.test(message)) {
    return " An array of arrays is made as one: const lists = new Array<Array<i32>>(n); then for (let v = 0; v < n; v++) lists[v] = new Array<i32>(); new Array<i32>(n) holds numbers only.";
  }
  if (code === "AS100" && /Closures/.test(message)) {
    return " A function here uses a variable of the function around it. Move it to the top level, next to run, and pass the values as parameters (or keep them in module-level let variables).";
  }
  if (code === "AS100" && /Iterators/.test(message)) {
    return " for…of does not compile in AssemblyScript: loop with an index, for (let k = 0; k < xs.length; k++) { const x = xs[k]; … }. For a Set or a Map, take xs = set.values() (or map.keys()) first and loop over that array the same way.";
  }
  if (code === "AS100" && /Spread/.test(message)) {
    return " There is no spread (...): loop over the array instead, for example to find its smallest value, or pass the values one by one.";
  }
  if (code === "TS2454") {
    return " Give the variable a value where it is declared, for example let used = new StaticArray<bool>(n); AssemblyScript has no undefined.";
  }
  if (code === "TS2540") {
    return " It is declared with const, so it cannot change: declare it with let.";
  }
  // A StaticArray has a fixed size and no methods to speak of; small models
  // called set/get/push on it 56 times in 72 runs (2026-11-24).
  const member =
    /Property '(\w+)' does not exist on type '[^']*?(StaticArray|Array)</.exec(
      message
    );
  if (code === "TS2339" && member?.[2] === "StaticArray") {
    return member[1] === "push" || member[1] === "pop"
      ? ` A StaticArray has a fixed size and cannot ${member[1]}: for a list that grows, declare it as Array<T> (new Array<i32>()) and use push, pop and length.`
      : ` A StaticArray is read and written by index, not with ${member[1]}(): write xs[i] to read and xs[i] = v to write. It has length but no get, set, has or push.`;
  }
  if (code === "TS2339" && member?.[2] === "Array" && member[1] === "values") {
    return " An Array has no values(): loop over it by index, for (let k = 0; k < xs.length; k++) { const x = xs[k]; … }. values() belongs to Set and Map.";
  }
  if (code === "TS2304") {
    return " The name is not declared where it is used: declare it first (let x = …) in this function or at the top level, or correct its spelling to a name that is declared.";
  }
  return "";
}

/** Each API function's signature, as SCAFFOLD_API shows it to the author. */
const API_SIGNATURES = new Map(
  [...SCAFFOLD_API.matchAll(/\b([a-zA-Z]\w*)\(([^()]*)\)(?::\s*(\w+))?/g)]
    .filter((m) => API_NAMES.has(m[1]))
    .map((m) => [m[1], `${m[1]}(${m[2]})${m[3] ? `: ${m[3]}` : ""}`])
);

/**
 * A wrong number of arguments (TS2554) does not say which call: name the
 * API function called at that spot and give its signature.
 */
function argumentHint(
  body: string,
  line: number | null,
  column: number | null
): string {
  if (line === null || column === null) return "";
  const text = body.split("\n")[line - 1] ?? "";
  let best: string | null = null;
  for (const call of text.matchAll(/\b([a-zA-Z]\w*)\s*\(/g)) {
    if (call.index > column - 1) break;
    if (API_SIGNATURES.has(call[1])) best = call[1];
  }
  return best ? ` The API function is ${API_SIGNATURES.get(best)}.` : "";
}

export function parseDiagnostics(
  stderr: string,
  body: string,
  signature?: string
): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const match of stderr.matchAll(ERROR_BLOCK)) {
    const [, code, message, line, column] = match;
    const at = bodyLine(Number(line), body);
    const bodyAt = at.inBody ? at.line : null;
    const columnAt = at.inBody ? Number(column) : null;
    const text =
      bodyAt === null ? "" : (body.split("\n")[bodyAt - 1] ?? "").trim();
    out.push({
      code,
      message:
        at.inBody || at.part === "prelude"
          ? explainMessage(code, message) +
            (code === "TS2554" ? argumentHint(body, bodyAt, columnAt) : "") +
            (text ? lineHint(code, message, text) : "")
          : `${explainMessage(code, message)} The entry point calls run with the params in order: declare it as \`function run${signature ?? "(...)"}: void\`.`,
      line: bodyAt,
      column: columnAt,
      ...(text
        ? {
            source:
              text.length > MAX_SOURCE
                ? `${text.slice(0, MAX_SOURCE - 1)}…`
                : text,
          }
        : {}),
    });
  }
  if (out.length === 0 && stderr.trim()) {
    out.push({
      code: "AS",
      message: stderr.trim().split("\n")[0],
      line: null,
      column: null,
    });
  }
  return out;
}

const ALLOWED_IMPORTS = new Set(["env.abort"]);
const REQUIRED_EXPORTS = [
  "memory",
  "__setup",
  "__run",
  "__outOffsetsPtr",
  "__outTargetsPtr",
  "__outWeightsPtr",
  "__inOffsetsPtr",
  "__inTargetsPtr",
  "__inWeightsPtr",
  "__scoresPtr",
  "__labelsPtr",
  "__listPtr",
  "__listLen",
  "__getValue",
];

/**
 * The compiled module may import nothing but `env.abort` and must export
 * exactly the scaffold's entry points. This is the boundary that keeps the
 * algorithm away from the network, the DOM and the user's stored data.
 */
export function checkModule(module: WebAssembly.Module): string[] {
  const problems: string[] = [];
  for (const entry of WebAssembly.Module.imports(module)) {
    const name = `${entry.module}.${entry.name}`;
    if (!ALLOWED_IMPORTS.has(name))
      problems.push(`The module imports ${name}, which is not allowed.`);
  }
  const exports = new Set(
    WebAssembly.Module.exports(module).map((e) => e.name)
  );
  for (const name of REQUIRED_EXPORTS) {
    if (!exports.has(name))
      problems.push(`The module does not export ${name}.`);
  }
  return problems;
}

type Asc = typeof import("assemblyscript/asc");
let compiler: Promise<Asc> | null = null;
const loadCompiler = () => (compiler ??= import("assemblyscript/asc"));

const fail = (
  stage: "check" | "compile" | "module",
  messages: string[],
  started: number
): CompileResult => ({
  ok: false,
  stage,
  diagnostics: messages.map((message) => ({
    code: stage,
    message,
    line: null,
    column: null,
  })),
  ms: performance.now() - started,
});

export async function compileAlgorithm(
  manifest: CustomManifest,
  body: string
): Promise<CompileResult> {
  const started = performance.now();
  const problems = bodyProblems(manifest, body);
  if (problems.length) return fail("check", problems, started);

  const asc = await loadCompiler();
  const files: Record<string, Uint8Array | string> = {};
  let stderr = "";
  const source = buildSource(manifest, body);
  const { error } = await asc.main(
    [
      "input.ts",
      "--outFile",
      "out.wasm",
      "--runtime",
      "stub",
      "-O3",
      "--maximumMemory",
      String(MAX_MEMORY_PAGES),
    ],
    {
      readFile: (name: string) => (name === "input.ts" ? source : null),
      writeFile: (name: string, contents: Uint8Array | string) => {
        files[name] = contents;
      },
      listFiles: () => [],
      stdout: { write: () => true },
      stderr: {
        write: (text: string | Uint8Array) => {
          stderr +=
            typeof text === "string" ? text : new TextDecoder().decode(text);
          return true;
        },
      },
    } as Parameters<Asc["main"]>[1]
  );
  const wasm = files["out.wasm"];
  if (error || !(wasm instanceof Uint8Array)) {
    return {
      ok: false,
      stage: "compile",
      diagnostics: parseDiagnostics(
        stderr || String(error ?? "No output"),
        body,
        runSignature(manifest)
      ),
      ms: performance.now() - started,
    };
  }
  const moduleProblems = checkModule(
    new WebAssembly.Module(wasm as BufferSource)
  );
  if (moduleProblems.length) return fail("module", moduleProblems, started);
  return { ok: true, wasm, ms: performance.now() - started };
}

/** Longest source line quoted in a diagnostic. */
const MAX_SOURCE = 120;

/**
 * Diagnostics as text for a repair request or the UI, one per line, with the
 * code they point at: `line 3, col 7: TS2304 Cannot find name 'x'. Line 3
 * is: "total += x;"`. A line number alone was not enough for qwen3.5 4B,
 * which resent the same cast error three times (2026-11-23).
 */
export function formatDiagnostics(diagnostics: readonly Diagnostic[]): string {
  return diagnostics
    .slice(0, 10)
    .map((d) =>
      d.line === null
        ? `${d.code}: ${d.message}`
        : `line ${d.line}, col ${d.column}: ${d.code} ${d.message}${
            d.source ? ` Line ${d.line} is: "${d.source}"` : ""
          }`
    )
    .join("\n");
}
