import { describe, expect, it } from "vitest";

import { manualManifest, parseRunSignature } from "./manual";
import type { AlgorithmDraft } from "./draft-tool";

describe("parseRunSignature", () => {
  it("reads typed parameters and maps AS types", () => {
    const result = parseRunSignature(`
function run(damping: f64, steps: i32, keep: bool): void {
  setValue(damping);
}
`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.params).toEqual([
      { key: "damping", label: "Damping", type: "number", default: 0 },
      { key: "steps", label: "Steps", type: "integer", default: 0 },
      { key: "keep", label: "Keep", type: "boolean", default: false },
    ]);
  });

  it("treats well-known and *node i32 names as node parameters", () => {
    const result = parseRunSignature(`
function run(source: i32, endNode: i32, hops: i32): void {}
`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.params.map((p) => [p.key, p.type])).toEqual([
      ["source", "node"],
      ["endNode", "node"],
      ["hops", "integer"],
    ]);
    expect(result.params[0].default).toBeUndefined();
  });

  it("accepts a parameterless run", () => {
    expect(parseRunSignature("function run(): void {\n}\n")).toEqual({
      ok: true,
      params: [],
    });
  });

  it("reports a missing run signature", () => {
    const result = parseRunSignature("function helper(): void {}");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems[0]).toMatch(/function run/);
  });

  it("rejects untyped parameters", () => {
    const result = parseRunSignature("function run(x): void {}");
    expect(result.ok).toBe(false);
  });
});

describe("manualManifest", () => {
  const aiDraft = (over: Partial<AlgorithmDraft> = {}): AlgorithmDraft => ({
    manifest: {
      name: "AI Heat",
      description: "Spreads heat from a source.",
      output: "node-scores",
      params: [
        { key: "source", label: "Start node", type: "node", default: "Alice" },
        { key: "steps", label: "Rounds", type: "integer", default: 10 },
      ],
      edgeTables: ["Knows"],
    },
    code: "function run(source: i32, steps: i32): void {}",
    explanation: "AI explanation",
    reason: "No built-in matches",
    ...over,
  });

  it("builds a manifest from the form and signature", () => {
    const result = manualManifest({
      code: "function run(alpha: f64): void { setValue(alpha); }",
      name: "Alpha",
      output: "value",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest).toMatchObject({
      name: "Alpha",
      output: "value",
      params: [{ key: "alpha", type: "number", default: 0 }],
    });
  });

  it("merges AI labels, defaults, node types, and edgeTables", () => {
    const result = manualManifest({
      code: "function run(source: i32, steps: i32): void {}",
      name: "AI Heat",
      output: "node-scores",
      ai: { draft: aiDraft() },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.params).toEqual([
      {
        key: "source",
        label: "Start node",
        type: "node",
        default: "Alice",
      },
      { key: "steps", label: "Rounds", type: "integer", default: 10 },
    ]);
    expect(result.manifest.edgeTables).toEqual(["Knows"]);
    expect(result.manifest.description).toBe("Spreads heat from a source.");
  });

  it("does not merge when the AssemblyScript type no longer matches", () => {
    const result = manualManifest({
      code: "function run(source: f64): void { setValue(source); }",
      name: "Changed",
      output: "value",
      ai: { draft: aiDraft() },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.manifest.params[0]).toMatchObject({
      key: "source",
      type: "number",
      default: 0,
    });
  });
});
