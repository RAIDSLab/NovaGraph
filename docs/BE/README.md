## NovaGraph v2 — High-Level Architecture

This is a concise overview. Each layer links to a local, detailed doc beside the code.

### Layers and flow

UI / Features -> MainController
MainController -> KuzuController
MainController -> IgraphController
IgraphController -> WASM (igraph C++)

- `src/MainController.ts` — Orchestrates init, exposes DB API and algorithms
  - Details: `../../src/README.md`
- `src/kuzu/KuzuController.ts` — Facade over storage services (in-memory/persistent; sync/async)
  - Details: `../../src/kuzu/README.md`
- `src/igraph/IgraphController.ts` — Prepares data and calls WASM algorithms
  - Details: `../../src/igraph/README.md`
- `src/wasm/graph.cpp` — C++ igraph core compiled to WASM with global graph state
  - Details: `../../src/wasm/README.md`

### Key data handoffs
- Kuzu snapshot -> arrays -> WASM graph rebuild
- Directedness enforced in `IgraphController` for specific algorithms
- WASM results mapped back to typed TS structures

### Folder trees

```
src/
|- MainController.ts
|- igraph/
|- kuzu/
|- wasm/
```

See each layer’s local doc for a deeper breakdown.

### Visualizer performance docs

现行开支规划与记录：[help/OVERHEAD.md](../help/OVERHEAD.md)。下列为历史方案，不自动等同未完成清单：

- [ALGO_NON_BLOCKING_UI_UPGRADE.md](./ALGO_NON_BLOCKING_UI_UPGRADE.md) — Phase 1/2/2.1 upgrade guide (Worker, rendering, before/after, validation)
- [ALGO_RENDERING_OPTIMIZATION_ROADMAP.md](./ALGO_RENDERING_OPTIMIZATION_ROADMAP.md) — Optimization backlog and implementation notes


