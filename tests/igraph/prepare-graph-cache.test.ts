import { describe, expect, test } from "vitest";

import { decidePrepareGraph } from "~/igraph/utils/prepareGraphCache";

describe("decidePrepareGraph", () => {
  test("skips parse and wasm rebuild when topology and directedness match", () => {
    expect(
      decidePrepareGraph(
        { topologyVersion: "abc", wasmDirectedness: true },
        "abc",
        true
      )
    ).toEqual({ skipParse: true, rebuildWasm: false });
  });

  test("skips parse but rebuilds wasm when only directedness changes", () => {
    expect(
      decidePrepareGraph(
        { topologyVersion: "abc", wasmDirectedness: true },
        "abc",
        false
      )
    ).toEqual({ skipParse: true, rebuildWasm: true });
  });

  test("parses and rebuilds when topology version is new", () => {
    expect(
      decidePrepareGraph(
        { topologyVersion: "abc", wasmDirectedness: true },
        "def",
        true
      )
    ).toEqual({ skipParse: false, rebuildWasm: true });
  });

  test("forceUndirected does not drop topology version identity", () => {
    const directed = decidePrepareGraph(
      { topologyVersion: "v1", wasmDirectedness: true },
      "v1",
      true
    );
    const undirected = decidePrepareGraph(
      { topologyVersion: "v1", wasmDirectedness: true },
      "v1",
      false
    );
    expect(directed.skipParse).toBe(true);
    expect(undirected.skipParse).toBe(true);
    expect(undirected.rebuildWasm).toBe(true);
  });
});
