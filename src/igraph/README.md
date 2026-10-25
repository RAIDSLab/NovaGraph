## IgraphController.ts — Role, Structure, Data Flow, Extensibility

- Role: Bridge between Kuzu graph state and WASM (C++ igraph). It:
  - Initializes an igraph Web Worker (WASM lives in the worker)
  - Compacts Store snapshots into topology arrays (`nodeIds` + `src`/`dst` TypedArrays) and transfers them
  - Caches parse/ID maps and WASM graph by topology version; directedness is tracked separately
  - Exposes graph algorithms with type-safe results

### Folder structure (`src/igraph/`)

```
igraph/
|- IgraphController.ts          # Orchestrates data prep + algorithm calls
|- types.ts                     # Types for module/inputs/results
|- utils/
|  |- parseKuzuToIgraphInput.ts # Converts Kuzu snapshot => arrays for WASM
|- algorithms/
   |- Centrality/               # Centrality wrappers (PageRank, etc.)
   |- Community/                # Communities (Louvain, Leiden, etc.)
   |- Misc/                     # Utilities (SCC/WCC, topo sort, etc.)
   |- PathFinding/              # BFS/DFS/Dijkstra/Yen/etc.
```

### Key responsibilities in controller
- Initialization
  - `initIgraph()`: loads WASM module via `createModule()`
  - `getIgraphModule()`: returns module or `null`
- Data preparation
  - `syncGraph(snapshot)`: `toCompactTopology` on the main thread, `postMessage` Transferable buffers
  - Worker caches compact + parseResult; `runAlgorithm` sends `graphVersion` only
  - WASM rebuilds only on topology change or directedness mismatch (`forceUndirected`)
- Safety
  - `checkInitialization()`: ensure WASM is ready
  - `_assertsDirected()`: guard for directed-only algorithms
- Algorithms
  - Traversal/connectivity, path/reachability, centrality, community, misc wrappers

### Data flow (high-level)

VisualizerStore snapshot -> IgraphController.syncGraph
IgraphController -> compact topology (Transferable) -> igraph Worker
Worker caches parseResult + topologyVersion
runAlgorithm(graphVersion) -> WASM (rebuild only on miss) -> Typed result

Notes:
- Some algorithms require directed graphs; others temporarily coerce to undirected for computation (`forceUndirected`). That does not change `topologyVersion`.
- Store still passes a full snapshot into `notifyIgraphGraphChanged`; the worker never receives node/edge attributes.
- Dense results (centrality, local clustering, Louvain/Leiden/fast greedy/label propagation/WCC/SCC) are remapped in the worker to Cosmograph index order and posted with `postMessage` transfer. Output tables are Top-K; Compare history keeps the typed arrays, not the table objects. Query and path results still return a sparse `colorMap`.

### Add a new algorithm (TypeScript side)
1. Bindings/types
   - Add any missing WASM function type to `src/igraph/types.ts` if needed.
2. Wrapper
   - Create a wrapper under `src/igraph/algorithms/<Category>/YourAlgo.ts` that:
     - Accepts `(GraphModule, parsedGraphData, ...params)`
     - Invokes the underlying WASM function
     - Returns a typed result
     - See src/igraph/algorithms/example.txt and other files in folder for examples
3. Controller method
   - Add a method to `IgraphController` that:
     - `checkInitialization()`
     - Delegate via `_runAlgorithm("yourName", args)` (worker prepares the graph)
     - Returns the typed wrapper result

For WASM-side algorithm guidance, see `../wasm/README.md`.


