## MainController.ts — Role, Structure, Data Flow

- Role: Orchestrates system initialization and exposes two main capabilities:
  - Database operations via `kuzuController` (see `kuzu/README.md` for details)
  - Graph analytics via `IgraphController` + WASM (see `igraph/README.md`)

### Section breakdown inside MainController
- Private sector
  - `_IgraphController`: lazy-initialized `IgraphController` instance
  - `_initKuzu()`: initialize Kuzu (persistent/async in current setup)
  - `_initIgraph()`: initialize WASM module through `IgraphController`
- Public sector
  - `constructor()`: wires `IgraphController` with `db.snapshotGraphState` and `db.getGraphDirection`
  - `getGraphModule()`: returns current WASM module (if initialized)
  - `initSystem()`: sequentially initializes Kuzu then iGraph/WASM
  - `getAlgorithm()`: returns the `IgraphController`
- `db` namespace (delegation surface for Kuzu)
  - Schema: `createNodeSchema`, `createSchema`, `createEdgeSchema`
  - Data: `createNode`, `updateNode`, `deleteNode`, `createEdge`, `updateEdge`, `deleteEdge`
  - Querying/Metadata: `executeQuery`, `getColumnTypes`, `snapshotGraphState`
  - Persistence ops: `createDatabase`, `deleteDatabase`, `listDatabases`, `connectToDatabase`, `getCurrentDatabaseName`, `saveDatabase`, `loadDatabase`
  - Virtual FS: `writeVirtualFile`, `deleteVirtualFile`
- `_internal` namespace
  - Schema inspection helpers: `getSingleSchemaProperties`, `getAllSchemaProperties`

### Usage (singleton)
- Singleton instance exported as `controller`. Frontend usage:

```ts
import { controller } from "./MainController";

await controller.initSystem();

// DB usage
await controller.db.createNode("Person", { name: { value: "Alice" } });

// Algorithms usage
const algo = controller.getAlgorithm();
const bfs = await algo.bfs("someNodeId");
```

### Data flow (high-level)

UI/Features -> MainController

MainController -> KuzuController

MainController -> IgraphController

IgraphController -> igraph WASM

The worker receives topology TypedArrays (`nodeIds` plus `src`/`dst`), not node attributes. Store still passes a full snapshot into `notifyIgraphGraphChanged`.

Worker algorithm results for dense centrality and community runs are Cosmograph-aligned TypedArrays (`nodeSize` / `nodeColor`, plus `data.scores` or `data.membership`). The worker transfers those buffers. Sparse path, query, and layer-slice results still use object `colorMap`.

Notes:
- `db.snapshotGraphState()` feeds `IgraphController` to rebuild WASM graph state as needed.
- Direction flag comes from `db.getGraphDirection()`; algorithms that require directed graphs enforce it in `IgraphController`.

### igraph background sync contract

- **`notifyIgraphGraphChanged(snapshot?)`** must be called only from **`VisualizerStore`** after the UI graph changes (`initialize`, `switchDatabase`, `setGraphState`, `addAndSetDatabase`, `refreshDatabaseList`).
- **Do not** call it from `controller.db.*`, import handlers, or `createDatabase` — import flow: `createDatabase` → import data → `store.addAndSetDatabase(snapshot)` → store notifies once (pass `snapshot` to avoid an extra Kuzu copy).
- `controller.db` methods are bound to the `MainController` instance in the constructor (`MainControllerDb`); private state (`_currentDatabasePersistent`, `_inMemoryGraphManager`) lives on the controller only.

### Pointers to more detail
- Database facade and storage modes: see `kuzu/README.md`
- Graph algorithms, data preparation, and WASM: see `igraph/README.md`


