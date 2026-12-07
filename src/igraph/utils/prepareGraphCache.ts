export type PrepareGraphCacheState = {
  topologyVersion: string | null;
  wasmDirectedness: boolean | null;
};

export type PrepareGraphDecision = {
  skipParse: boolean;
  rebuildWasm: boolean;
};

/**
 * Decide whether to re-parse compact topology and whether to rebuild the WASM graph.
 * Directedness is independent of topologyVersion so forceUndirected cannot invalidate
 * the controller's graphVersion.
 */
export function decidePrepareGraph(
  state: PrepareGraphCacheState,
  topologyVersion: string,
  nextDirected: boolean
): PrepareGraphDecision {
  const skipParse =
    state.topologyVersion !== null && state.topologyVersion === topologyVersion;
  const rebuildWasm = !skipParse || state.wasmDirectedness !== nextDirected;
  return { skipParse, rebuildWasm };
}
