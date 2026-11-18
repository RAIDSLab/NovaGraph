# NovaGraph

A **zero-install, local-first** visual graph analytics system for the browser.

Graph analysis is no longer only for database and graph-processing experts. Students, domain scientists, and analysts need to inspect a graph, run standard algorithms, and understand the result. NovaGraph puts that whole path — import, analysis, visual interpretation, local persistence, and export — into one client-side application. There is nothing to install and no remote compute: open a tab, load a graph, and start exploring.

## Why NovaGraph

Lightweight graph analysis needs two things:

- **On-demand analysis.** Run a standard algorithm when you need it — PageRank, BFS, community detection — without first installing a graph database, provisioning a cloud service, or writing Cypher or analysis scripts.
- **Interactive visualisation.** See the result on the graph itself: node colour, size, and highlighted structure stay linked to the algorithm output, not parked in a detached table or a second tool.

NovaGraph is:

- **Zero-install.** Open a browser tab, import a graph, and run common algorithms without installing software, managing a server, or writing query or analysis code.
- **End-to-end.** Import, analyse, inspect on the canvas, persist a local workspace, and export all happen in one environment.
- **Client-side.** [igraph](https://igraph.org/) runs analytics and [Kuzu](https://kuzudb.github.io/docs) stores and queries the graph in the browser; computation never leaves the device.
- **In-memory or persistent.** Use a transient graph for a quick experiment, or save a workspace locally (IndexedDB) and reopen it later on the same device.

## Features

- **Import or build a graph.** Load CSV, JSON, TXT, GraphML, or GEXF, or construct typed nodes and edges in a schema-driven editor.
- **Run algorithms without code.** Traversal, path finding, centrality, community detection, and similarity — results are linked back to the canvas (node colour, size, highlighted edges) and a structured output table.
- **Inspect.** Algorithm outputs are drawn on the graph — node colour, size, and highlighted edges — so you can read the result by looking at the canvas.
- **Local workspaces.** Keep graphs in memory for a session, or persist them in the browser and switch between workspaces without leaving the page.
- **Optional Cypher.** Write Kuzu Cypher when you want a query; it is not required for the core analysis path.

### Algorithms

| Category | Algorithms |
| --- | --- |
| Traversal & connectivity | BFS, DFS, SCC, WCC, topological sort, random walk, check adjacency |
| Path & reachability | Dijkstra (A–B, A–all), Bellman–Ford (A–B, A–all), Yen, MST, graph diameter, Eulerian path, Eulerian circuit |
| Centrality | PageRank, betweenness, closeness, eigenvector, harmonic, degree, node strength |
| Community detection | Louvain, Leiden, label propagation, fast greedy, k-core, local clustering coefficient, triangle count |
| Similarity & matching | Jaccard, missing-edge prediction |

## Architecture

Four client-side layers, all in the browser:

```
Presentation     React UI + Cosmograph (WebGL)
        │
Orchestration    MainController  (unified db + algorithm API)
        │
   ┌────┴────┐
Storage     Analytics
Kuzu WASM   igraph WASM
IndexedDB   Web Worker
or in-memory
```

The presentation layer never talks to a backend. Orchestration hides whether the graph is persistent or in-memory: both expose the same snapshot interface, so algorithms and the canvas follow one workflow. After an algorithm finishes, results are mapped back onto the visualisation as encodings and as a result table. Persistent mode uses Kuzu-WASM in a Web Worker with IndexedDB; in-memory mode keeps the graph in RAM for fast temporary analysis.

## Getting started

### Live demo

The fastest way to try NovaGraph is the hosted app:

**https://novagraph-flame.vercel.app/**

### Interactive Docker build (recommended)

```bash
./docker-build.sh
```

The script asks for a Kuzu mode, then a service and action:

```
  1. inmemory sync
  2. inmemory async
  3. persistent sync
  4. persistent async   (default)
```

- **Service:** `novagraph-dev` (development) or `novagraph-prod` (production)
- **Action:** `run`, `build`, or `rebuild`
- **Benchmark timing:** off or on
- **AI assist:** off (default) or on

Development is served at `http://localhost:5173`. Production is served at `http://localhost:3000`.

With AI assist on, the AI settings page is served on its own port, `http://localhost:5174` (development) or `http://localhost:3001` (production), and both origins are built into the bundles. To serve under other host names, set `APP_ORIGIN` and `AI_FRAME_ORIGIN` before running the script. Switching AI assist on or off for production needs `build` or `rebuild`, not `run`. See [ai-frame/README.md](ai-frame/README.md).

### Manual Docker build

**Development**

```bash
docker build -t novagraph-dev --target development .

docker run --rm -v $(pwd):/host novagraph-dev \
  cp ./src/graph.js ./src/graph.wasm ./src/graph.d.ts /host/src/

docker run -it --rm -v $(pwd):/src -w /src -p 5173:5173 -v /src/node_modules \
  -e NODE_ENV=development \
  -e KUZU_TYPE=persistent \
  -e VITE_KUZU_TYPE=persistent \
  -e KUZU_MODE=async \
  -e VITE_KUZU_MODE=async \
  novagraph-dev
```

Rebuild the image whenever `package.json`, `package-lock.json`, or the WASM sources (`wasm/`) change.

**Production**

```bash
docker build -t novagraph-prod --target=production \
  --build-arg KUZU_TYPE=persistent \
  --build-arg KUZU_MODE=async \
  --build-arg KUZU_DB_PATH=/data/db .

docker run -it -p 3000:3000 novagraph-prod
```

With AI assist, pass both origins at build time and publish the second port:

```bash
docker build -t novagraph-prod --target=production \
  --build-arg APP_ORIGIN=http://localhost:3000 \
  --build-arg AI_FRAME_ORIGIN=http://localhost:3001 .

docker run -it -p 3000:3000 -p 3001:3001 novagraph-prod
```

### Local development (without Docker)

```bash
npm install
npm run dev
```

### AI assist tests

| Command | Coverage |
| --- | --- |
| `npm test -- dev/ai-assist` | Model response parsing, algorithm parameters, Cypher guards and repairs, conversation context, result sharing, provider adapters, and iframe protocol. |
| `npm run test:ai:e2e` | Chromium checks the two-origin production build with a mock model and real Kuzu and igraph. It covers key isolation, step-by-step plans, confirmation before execution, Cypher repair, result sharing, and the zero-row repair flow. |
| `npm run eval:ai` | Checks the fixtures and reference Cypher queries on the demo graph. Set `AI_EVAL_PROVIDER` and `AI_EVAL_MODEL` to score a real model on routing, query results, and acceptable plan step sequences. |
| `npm run eval:ai:compare` | Runs the same 11 questions in both workspace modes plus the 35-query persistent suite and five dependent workflows on `qwen3.5-4b-128k-accurate:latest` and `qwen3.5-9b-32k-accurate:latest` through Ollama. |

The comparison uses the seeded demo graph and a fresh conversation per question. In both modes it scores the algorithm ID and the exact dialog settings separately. A query for an algorithm task fails the preference check. Four data questions require a visible `cannot_do` response in memory and matching Kuzu result rows in persistent mode. A request to edit graph data requires `cannot_do` in both modes. A missed expectation fails the paired test; the runner still evaluates the second model. The 35-query suite is scored separately, overlaps the paired set, and retains its 70% pass threshold.

Set `AI_EVAL_BASE_URL` to your reachable Ollama endpoint including `/v1` (default `http://localhost:11434/v1`). The comparison saves model reports under `dev/ai-eval/results/workspace-*/`. To display a completed comparison again, pass its JSON files to `npm run eval:ai:compare --`.

Install the E2E browser once with `npx playwright install --only-shell chromium` (add
`--with-deps` on a fresh Linux machine). The browser suite starts local
servers on ports 47573 and 47574 (override the first with `AI_E2E_PORT`) and
intercepts requests to a mock endpoint on 47575. Its build goes into
`.ai-e2e/build`. It requires no API key or running model.

### Kuzu configuration

| Variable | Values | Default | Meaning |
| --- | --- | --- | --- |
| `KUZU_TYPE` | `inmemory` \| `persistent` | `persistent` | In-memory (lost on refresh) vs IndexedDB |
| `KUZU_MODE` | `sync` \| `async` | `async` | Main thread vs Web Worker |
| `KUZU_DB_PATH` | path | — | Optional path for persistent mode |

Production builds bake this in at compile time. Development reads it at runtime.

The containerized app can be deployed to any Docker-capable platform (AWS ECS, Google Cloud Run, Azure Container Apps, Fly.io, Railway, and similar).

## Tech stack

- **Frontend:** React, React Router, Tailwind CSS, MobX
- **Visualization:** Cosmograph (WebGL)
- **Storage & query:** Kuzu WASM
- **Algorithms:** igraph compiled to WebAssembly with Emscripten
