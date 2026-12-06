import { describe, expect, it, vi } from "vitest";

import { compileAlgorithm, lineHint } from "./compile";
import type { CustomManifest } from "./contract";
import { executeAlgorithm } from "./execute";
import { integerMinMaxFix } from "./integer-min-max";
import { generateAlgorithm, sampleGraph, type GenerateDeps } from "./generate";
import { sampleExpectation, sampleResultProblem } from "./sample-checks";
import { nestedFunctionProblems, rewriteDraftBody } from "./scaffold";

const facts = { directed: true, weighted: false, nodeCount: 6 };
const value: CustomManifest = {
  name: "Test",
  description: "Test algorithm",
  output: "value",
  params: [],
};
const noChat = async () => {
  throw new Error("This draft should not need a model request.");
};
const deps: GenerateDeps = {
  chat: noChat,
  compile: compileAlgorithm,
  run: async (wasm, manifest, graph, args) =>
    executeAlgorithm(wasm, manifest, graph, args),
};

describe("automatic nested helper extraction", () => {
  it("runs recursive helpers with captured mutable state, arrays and a parameter", async () => {
    const manifest: CustomManifest = {
      ...value,
      params: [{ key: "start", type: "node", label: "Start", default: 1 }],
    };
    const code = `function run(start: i32): void { const n = nodeCount();
      let count = 0;
      let total = 0.0;
      const seen = new StaticArray<bool>(n);
      function visit(v: i32): void {
        if (seen[v]) return;
        seen[v] = true;
        count++;
        register(v);
        if (v + 1 < n) visit(v + 1);
      }
      function register(v: i32): void { if (v >= start) total += 0.5; }
      visit(start);
      setValue(<f64>count + total);
    }`;
    const result = await generateAlgorithm("Compute a value.", facts, deps, {
      firstDraft: { manifest, code, explanation: "Visit increasing node IDs." },
      repairs: 0,
    });
    expect(result.ok).toBe(true);
    expect(result.trace.attempts.map(({ stage }) => stage)).toEqual(["ok"]);
    expect(result.trace.fixes?.[0]).toContain("Moved visit, register");
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.draft.code).toContain(
      "lifted_seen = new StaticArray<bool>(lifted_n)"
    );
    expect(
      executeAlgorithm(result.wasm, manifest, sampleGraph(true, false), [1])
    ).toMatchObject({
      ok: true,
      output: { kind: "value", value: 7.5 },
    });
    // Captured state must start fresh for another invocation with different inputs.
    expect(
      executeAlgorithm(result.wasm, manifest, sampleGraph(true, false), [4])
    ).toMatchObject({
      ok: true,
      output: { kind: "value", value: 3 },
    });
  });

  it.each([
    "let state = makeState(); function get(): i32 { return state; } setValue(<f64>get());",
    "let n = 0; function get(): i32 { return n; } const fn = get; setValue(<f64>fn());",
    "function get(): i32 { return n; } setValue(<f64>get()); let n = 0;",
    "let n = 0; function get(): i32 { return n; } const xs = new Array<i32>(); xs.sort((a: i32, b: i32): i32 => a - n); setValue(<f64>get());",
  ])(
    "leaves ambiguous captures and placement for diagnostic repair",
    async (body) => {
      const code = `function run(): void { ${body} }`;
      expect(await rewriteDraftBody(code)).toEqual({ code, fixes: [] });
    }
  );

  // Names are resolved by scope, and helpers in a block are lifted too
  // (qwen3.5 4B/9B drafts, 2026-11-24). Each body sets the value 7.
  it.each([
    [
      "a parameter that shadows a name of run's",
      "let n = 3; function get(n: i32): i32 { return n + 4; } setValue(<f64>get(n));",
    ],
    [
      "a helper's local that shadows a name of run's",
      "const xs = new Array<i32>(); xs.push(5); function sum(): i32 { const xs = new Array<i32>(); xs.push(2); return xs[0]; } setValue(<f64>(xs[0] + sum()));",
    ],
    [
      "a helper in a loop block capturing the block's own variable",
      "let total = 0; for (let k = 1; k <= 2; k++) { const step: i32 = k * 2; function add(): void { total += step + 0; } add(); } setValue(<f64>(total + 1));",
    ],
    [
      "two helpers of the same name in different blocks",
      "let total = 0; if (nodeCount() > 0) { function f(): i32 { return 3; } total += f(); } if (nodeCount() > 0) { function f(): i32 { return 4; } total += f(); } setValue(<f64>total);",
    ],
  ])("lifts %s", async (_, body) => {
    const code = `function run(): void { ${body} }`;
    const result = await generateAlgorithm("Compute a value.", facts, deps, {
      firstDraft: { manifest: value, code, explanation: "Seven." },
      repairs: 0,
    });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.trace.fixes?.[0]).toContain("out of run");
    expect(
      executeAlgorithm(result.wasm, value, sampleGraph(true, false), [])
    ).toMatchObject({ ok: true, output: { kind: "value", value: 7 } });
  });

  it("lifts multiple levels of helpers that only capture run's state", async () => {
    const code = `function run(): void {
      const n = nodeCount();
      const slots: StaticArray<i32>[n] = new StaticArray<i32>(n);
      let total = 0;
      function collect(start: i32): void {
        function visit(v: i32): void {
          slots[v] = v + 1;
          total += slots[v];
          if (v == 0) visit(1);
        }
        visit(start);
        total += 4;
      }
      collect(0);
      setValue(<f64>total);
    }`;
    const result = await generateAlgorithm("Compute a value.", facts, deps, {
      firstDraft: { manifest: value, code, explanation: "Seven." },
      repairs: 0,
    });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.trace.fixes).toEqual([
      expect.stringContaining('size from the type of "slots"'),
      expect.stringContaining("Moved collect, visit out of run"),
    ]);
    expect(nestedFunctionProblems(result.draft.code)).toEqual([]);
    expect(
      executeAlgorithm(result.wasm, value, sampleGraph(true, false), [])
    ).toMatchObject({ ok: true, output: { kind: "value", value: 7 } });
  });

  it("keeps captures of another helper's parameters for diagnostic repair", async () => {
    const code = `function run(): void { function outer(n: i32): i32 { function inner(): i32 { return n; } return inner(); } setValue(<f64>outer(3)); }`;
    expect(await rewriteDraftBody(code)).toEqual({ code, fixes: [] });
  });

  it("lifts past an arrow function that uses only its own parameters", async () => {
    const code = `function run(): void {
      const n = nodeCount();
      let count = 0;
      function visit(v: i32): void { count += v < n ? 1 : 0; }
      for (let v = 0; v < n; v++) visit(v);
      const xs = new Array<i32>();
      xs.push(2);
      xs.push(1);
      xs.sort((a: i32, b: i32): i32 => a - b);
      setValue(<f64>(count + xs[0]));
    }`;
    const result = await rewriteDraftBody(code);
    expect(result.fixes).toEqual([
      expect.stringContaining("Moved visit out of run"),
    ]);
    expect(nestedFunctionProblems(result.code)).toEqual([]);
  });

  it("retains the existing diagnostic when extraction is unsafe", async () => {
    const code = `function run(): void {
      const state = Math.floor(2.5);
      function get(): i32 { return state; }
      setValue(<f64>get());
    }`;
    const result = await generateAlgorithm("Compute a value.", facts, deps, {
      firstDraft: { manifest: value, code, explanation: "Count." },
      repairs: 0,
    });
    expect(result).toMatchObject({
      ok: false,
      trace: { attempts: [{ stage: "check" }] },
      problems: [
        expect.stringContaining("get is declared inside another function"),
      ],
    });
  });
});

describe("task-specific sample checks", () => {
  it("detects reversed output even when the default sample has no path", async () => {
    const manifest = { ...value, output: "node-list" as const };
    const reverse = `function run(): void {
      for (let i = 0; i < outDegree(0); i++) {
        const u = outNeighbor(0, i);
        for (let j = 0; j < outDegree(u); j++) {
          if (outNeighbor(u, j) == 5) {
            addNode(5); addNode(u); addNode(0); return;
          }
        }
      }
    }`;
    const question =
      "List the nodes on the path from node 0 to node 5 with the fewest hops.";
    const draft = { manifest, code: reverse, explanation: "Find the path." };
    const chat: GenerateDeps["chat"] = vi.fn(async (request) => {
      expect(request.messages[0].content).toContain("start at 0 and end at 5");
      return {
        toolCall: {
          name: "draft_algorithm",
          input: {
            ...manifest,
            code: reverse.replace(
              "addNode(5); addNode(u); addNode(0)",
              "addNode(0); addNode(u); addNode(5)"
            ),
            explanation: draft.explanation,
          },
        },
        text: "",
        meta: {
          model: "fixture",
          usage: null,
          stopReason: "tool_use",
          latencyMs: 0,
          toolCallCount: 1,
        },
      };
    });
    const result = await generateAlgorithm(
      question,
      facts,
      { ...deps, chat },
      {
        firstDraft: draft,
        repairs: 1,
      }
    );
    expect(result.ok).toBe(true);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(result.trace.attempts.map(({ stage }) => stage)).toEqual([
      "sample-output",
      "ok",
    ]);
  });

  it("checks edge direction and ordered endpoints, and leaves ordinary lists alone", () => {
    const manifest: CustomManifest = {
      ...value,
      output: "node-list",
      params: [
        { key: "to", label: "Destination", type: "node", default: 2 },
        { key: "from", label: "Source", type: "node", default: 0 },
      ],
    };
    const graph = sampleGraph(true, false);
    const expected = sampleExpectation(
      "Return the path from A to B.",
      manifest,
      [2, 0],
      graph
    )!;
    expect(expected).toMatchObject({ kind: "path", source: 0, target: 2 });
    expect(
      sampleResultProblem(expected, graph, {
        kind: "node-list",
        nodes: Int32Array.of(0, 3, 2),
      })
    ).toContain("No directed edge from 0 to 3");
    expect(
      sampleExpectation(
        "List common neighbours of two nodes.",
        manifest,
        [2, 0],
        graph
      )
    ).toBeNull();
    expect(
      sampleExpectation(
        "List the intermediate nodes on the path.",
        manifest,
        [2, 0],
        graph
      )
    ).toBeNull();
  });

  it("rejects negative and unnormalized probability distributions", () => {
    const manifest = { ...value, output: "node-scores" as const };
    const graph = sampleGraph(true, false);
    const expected = sampleExpectation(
      "Return the stationary distribution.",
      manifest,
      [],
      graph
    )!;
    const judge = (scores: number[]) =>
      sampleResultProblem(expected, graph, {
        kind: "node-scores",
        scores: Float64Array.from(scores),
      });
    expect(judge([0.5, 0.5, 0, 0, 0, 0])).toBeNull();
    expect(judge([0.5, 0.75, 0, 0, 0, 0])).toContain("sum to 1.25, expected 1");
    expect(judge([-0.25, 1.25, 0, 0, 0, 0])).toContain("non-negative");
    expect(
      sampleExpectation(
        "Return expected hops given restart probability 0.15.",
        manifest,
        [],
        graph
      )
    ).toBeNull();
  });

  // No check is written for one evaluation question: a core-number task
  // and the walker's "share of its time" get only the general checks.
  it("has no task-specific check for evaluation questions", () => {
    const manifest = { ...value, output: "node-scores" as const };
    for (const task of [
      "For every node, compute its core number: the largest k such that the node belongs to a subgraph where every node has at least k neighbours.",
      "A random walker starts at node 0. At every step it moves to a random neighbour, but with probability 0.15 it jumps back to node 0 instead. What share of its time does the walker spend at each node in the long run?",
    ])
      expect(
        sampleExpectation(task, manifest, [], sampleGraph(false, false))
      ).toBeNull();
  });
});

it("explains collection size, tuple and destructuring compiler diagnostics", () => {
  expect(
    lineHint("TS2349", "Type i32 is not callable", "setValue(seen.size());")
  ).toContain("collection.size");
  expect(
    lineHint("TS1110", "Type expected", "function pair(): [i32, i32] {")
  ).toContain("Tuple types");
  expect(
    lineHint("TS1003", "Identifier expected", "const [a, b] = pair();")
  ).toContain("Destructuring");
  expect(
    lineHint(
      "AS200",
      "Conversion requires an explicit cast",
      "let n: i32 = Infinity;"
    )
  ).toContain("i32.MAX_VALUE");
});

describe("Math.min, Math.max and Math.abs on integers", () => {
  it("rewrites the declaration the compiler traces back to, without a repair round", async () => {
    const code = `function run(): void {
  const n = nodeCount();
  const last = Math.max(n - 1, 0);
  const marks = new StaticArray<i32>(n);
  marks[last] = 1;
  const k: i32 = last;
  setValue(<f64>(marks[k] + k));
}`;
    const result = await generateAlgorithm("Compute a value.", facts, deps, {
      firstDraft: { manifest: value, code, explanation: "Mark the last node." },
      repairs: 0,
    });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.draft.code).toContain("const last = max<i32>(n - 1, 0);");
    expect(result.trace.fixes).toEqual([
      expect.stringContaining("min<i32>/max<i32>/abs<i32>"),
    ]);
  });

  it("rewrites Math.abs too (qwen3.5 9B, coreness)", async () => {
    const code = `function run(): void {
  const n = nodeCount();
  const core = new StaticArray<i32>(n);
  for (let v = 0; v < n; v++) core[v] = Math.abs(<i32>degree(v));
  setValue(<f64>core[0]);
}`;
    const result = await generateAlgorithm("Compute a value.", facts, deps, {
      firstDraft: { manifest: value, code, explanation: "Degree of node 0." },
      repairs: 0,
    });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.draft.code).toContain("core[v] = abs<i32>(<i32>degree(v));");
  });

  it("rewrites a call on the reported line", () => {
    const fixed = integerMinMaxFix("let a: i32 = 0;\na = Math.min(a, 3);", [
      {
        code: "AS200",
        message:
          "Conversion from type 'f64' to 'i32' requires an explicit cast.",
        line: 2,
        column: 5,
      },
    ]);
    expect(fixed?.code).toBe("let a: i32 = 0;\na = min<i32>(a, 3);");
  });

  it("leaves other errors and real-number uses alone", async () => {
    expect(
      integerMinMaxFix("const x = Math.min(1.5, 2.0);", [
        {
          code: "TS2304",
          message: "Cannot find name 'y'.",
          line: 1,
          column: 1,
        },
      ])
    ).toBeNull();
    // Math.min on real numbers assigned to an i32: the rewrite would not
    // compile either, so the draft goes back unchanged.
    const code = `function run(): void {
  const half = Math.min(0.5, 1.5);
  const k: i32 = half;
  setValue(<f64>k);
}`;
    const result = await generateAlgorithm("Compute a value.", facts, deps, {
      firstDraft: { manifest: value, code, explanation: "Half." },
      repairs: 0,
    });
    expect(result.ok).toBe(false);
    expect(result.trace.fixes ?? []).toEqual([]);
  });
});

// The four pipeline fixes from the failures of the 2026-11-24 runs (20
// questions, qwen3.5 4B/9B). Each is general: none names a question.
describe("pipeline fixes from the 2026-11-24 failures", () => {
  it("reports a syntax error instead of nested functions when the code does not parse", async () => {
    // A missing brace makes the next top-level function look nested.
    const code = `function run(): void {
  for (let v = 0; v < nodeCount(); v++) {
    setScore(v, 1.0);
}
function helper(v: i32): i32 { return v; }`;
    expect(nestedFunctionProblems(code)).not.toEqual([]);
    const result = await rewriteDraftBody(code);
    expect(result.syntax).toMatch(/^line \d+, col \d+: syntax error: /);
    const generated = await generateAlgorithm("Score nodes.", facts, deps, {
      firstDraft: {
        manifest: { ...value, output: "node-scores" },
        code,
        explanation: "x",
      },
      repairs: 0,
    });
    expect(generated.trace.attempts[0].problems[0]).toContain("syntax error");
  });

  it("explains StaticArray methods the compiler rejects", () => {
    const message = (property: string, type: string) =>
      `Property '${property}' does not exist on type '~lib/staticarray/StaticArray<${type}>'.`;
    expect(
      lineHint("TS2339", message("set", "bool"), "seen.set(u, true);")
    ).toContain("xs[i] = v");
    expect(
      lineHint("TS2339", message("push", "i32"), "adj[u].push(v);")
    ).toContain("Array<T>");
    expect(
      lineHint(
        "TS2339",
        "Property 'values' does not exist on type '~lib/array/Array<i32>'.",
        "const xs = list.values();"
      )
    ).toContain("by index");
  });

  it("gives top-level helpers the variables of run they use", async () => {
    // qwen3.5 9B, condensation (2026-11-24): dfs at the top level reads
    // run's visited and count.
    const code = `function run(): void {
  const n = nodeCount();
  const visited = new StaticArray<bool>(n);
  let count = 0;
  for (let v = 0; v < n; v++) if (!visited[v]) { dfs(v); count++; }
  setValue(<f64>count);
}
function dfs(v: i32): void {
  if (visited[v]) return;
  visited[v] = true;
  for (let i = 0; i < degree(v); i++) dfs(neighbor(v, i));
}`;
    const result = await generateAlgorithm("Count components.", facts, deps, {
      firstDraft: { manifest: value, code, explanation: "x" },
      repairs: 0,
    });
    if (!result.ok) throw new Error(result.problems.join("\n"));
    expect(result.trace.fixes?.join(" ")).toContain("Made run's visited");
    // Nodes 0-4 are one part, node 5 another.
    expect(
      executeAlgorithm(result.wasm, value, sampleGraph(false, false), [])
    ).toMatchObject({ ok: true, output: { kind: "value", value: 2 } });
  });

  it("infers the type of a length and of integer arithmetic for a lift", async () => {
    const code = `function run(): void {
  const xs = new Array<i32>();
  xs.push(4);
  const m = xs.length;
  let last = m - 1;
  function get(): i32 { return xs[last] + m; }
  setValue(<f64>get());
}`;
    const result = await rewriteDraftBody(code);
    expect(result.fixes.join(" ")).toContain("Moved get out of run");
  });

  it("rejects a draft that never writes its output, even when sent back unchanged", async () => {
    const code = `function run(): void {
  const n = nodeCount();
  const hub = new StaticArray<f64>(n);
  for (let v = 0; v < n; v++) hub[v] = 1.0;
}`;
    const manifest = { ...value, output: "node-scores" as const };
    const chat = vi.fn(async () => ({
      toolCall: {
        name: "draft_algorithm",
        input: { ...manifest, code, explanation: "x", reason: "r" },
      },
      text: "",
      meta: { stopReason: "tool_calls" } as never,
    }));
    const result = await generateAlgorithm(
      "Score nodes.",
      facts,
      { ...deps, chat },
      { firstDraft: { manifest, code, explanation: "x" }, repairs: 2 }
    );
    expect(result.ok).toBe(false);
    expect(
      result.trace.attempts.every((a) => a.stage === "sample-output")
    ).toBe(true);
    expect(result.trace.attempts[0].problems[0]).toContain(
      "never calls setScore"
    );
  });
});
