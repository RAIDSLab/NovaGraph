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
- **Optional Copilot.** Ask a graph question in natural language and get an algorithm or a Cypher query to review and run. It is off unless enabled, and the model never sees the graph's nodes or edges unless a result is shared on purpose.
- **In-memory or persistent.** Use a transient graph for a quick experiment, or save a workspace locally (IndexedDB) and reopen it later on the same device.

## Features

- **Import or build a graph.** Load CSV, JSON, TXT, GraphML, or GEXF, or construct typed nodes and edges in a schema-driven editor.
- **Run algorithms without code.** Traversal, path finding, centrality, community detection, and similarity — results are linked back to the canvas (node colour, size, highlighted edges) and a structured output table.
- **Inspect.** Algorithm outputs are drawn on the graph — node colour, size, and highlighted edges — so you can read the result by looking at the canvas.
- **Local workspaces.** Keep graphs in memory for a session, or persist them in the browser and switch between workspaces without leaving the page.
- **Optional Cypher.** Write Kuzu Cypher when you want a query; it is not required for the core analysis path.
- **NovaGraph Copilot.** Turn a natural-language question into a filled-in algorithm dialog, a read-only Cypher draft, or a new algorithm. See [NovaGraph Copilot](#novagraph-copilot).

### Algorithms

| Category | Algorithms |
| --- | --- |
| Traversal & connectivity | BFS, DFS, SCC, WCC, topological sort, random walk, check adjacency |
| Path & reachability | Dijkstra (A–B, A–all), Bellman–Ford (A–B, A–all), Yen, MST, graph diameter, Eulerian path, Eulerian circuit |
| Centrality | PageRank, betweenness, closeness, eigenvector, harmonic, degree, node strength |
| Community detection | Louvain, Leiden, label propagation, fast greedy, k-core, local clustering coefficient, triangle count |
| Similarity & matching | Jaccard, missing-edge prediction |

### NovaGraph Copilot

Copilot is an optional AI assistant in the algorithm sidebar. A question such as *"Which airports do the most connections pass through?"* becomes a suggestion with a one-line reason, for example *Run Betweenness Centrality*. Copilot only fills in the algorithm dialog or the query editor; nothing runs until it is reviewed and run.

- **Ask in Natural Language.** Copilot picks a built-in algorithm and fills in its parameters, or drafts a read-only Cypher query. Parameters are checked against the algorithm's inputs and node names against the loaded graph. Query drafts pass a read-only guard, local structure checks and Kuzu `EXPLAIN`, with automatic repair rounds. A query that fails or returns no rows can be sent back with **Ask AI to fix**.
- **New algorithms on demand.** When no built-in algorithm or query computes the answer, Copilot writes an AssemblyScript algorithm. It is compiled in a worker, test-run on sample graphs and on a generated graph the size of the loaded one, and shown in the **Code** tab for review. Its results are marked unverified. The Code tab also accepts hand-written algorithms.
- **Results explained.** Ask about the result on screen and get an explanation grounded in the app's own numbers, with suggested next steps. A result is shared as a small summary with exact counts, and the model reads more entries only on request.
- **Multi-step plans.** In plan mode, Copilot proposes 2 to 4 steps first; once approved, they run in order and build on each other.
- **Conversations.** Follow-up questions keep earlier turns, fitted to the model's context window, and past conversations are kept in a history panel. The panel shows context and token usage.
- **Bring any model.** Anthropic, OpenAI, Google Gemini, DeepSeek, Z.AI, MiniMax or any OpenAI-compatible endpoint with an API key; a local model through Ollama; or **Local CLI**, which uses Claude Code, Codex or Antigravity already signed in on the user's computer.

**Privacy.** The API key is entered and stored only in a separate-origin page (`ai-frame/`) embedded as an iframe, so no script in the app can read it; the app talks to it over a message channel with no message for the key or the endpoint. Requests go from the browser straight to the model provider, with no server in between. A request carries the question, the graph schema and earlier turns, never the nodes or edges. Result sharing is on by default for local models and off for remote ones.

Copilot is off unless `VITE_AI_FRAME_ORIGIN` is set at build time. To enable it, see [Getting started](#getting-started) and [ai-frame/README.md](ai-frame/README.md).

## Architecture

Four client-side layers, all in the browser:

```
Presentation     React UI + Cosmograph (WebGL)    ┄┄  AI frame (iframe, own origin)
        │                                             Copilot model calls
        │
Orchestration    MainController  (unified db + algorithm API)
        │
   ┌────┴────┐
Storage     Analytics
Kuzu WASM   igraph WASM
IndexedDB   Web Worker
or in-memory
```

The presentation layer never talks to a backend. Orchestration hides whether the graph is persistent or in-memory: both expose the same snapshot interface, so algorithms and the canvas follow one workflow. After an algorithm finishes, results are mapped back onto the visualisation as encodings and as a result table. Persistent mode uses Kuzu-WASM in a Web Worker with IndexedDB; in-memory mode keeps the graph in RAM for fast temporary analysis. Copilot, when enabled, sits beside the presentation layer: its model calls go through the AI frame, and its suggestions enter the same orchestration path as a user's own algorithm run or query.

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
- **Copilot:** off (default) or on

Development is served at `http://localhost:5173`. Production is served at `http://localhost:3000`.

With Copilot on, the AI settings page is served on its own port, `http://localhost:5174` (development) or `http://localhost:3001` (production), and both origins are built into the bundles. To serve under other host names, set `APP_ORIGIN` and `AI_FRAME_ORIGIN` before running the script. Switching Copilot on or off for production needs `build` or `rebuild`, not `run`. See [ai-frame/README.md](ai-frame/README.md).

AI settings also offer **Local CLI**: a command-line agent installed and signed in on the user's computer (Claude Code `claude`, Codex `codex` or Antigravity `agy`) instead of an API key. The user does not need this repository: the AI settings page serves a self-contained bridge script and shows the command that downloads and starts it with Node.js. See [Local CLI bridge](ai-frame/README.md#local-cli-bridge).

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

With Copilot, pass both origins at build time and publish the second port:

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

To try Copilot locally, set the two origins (for example in `.env` at the repository root) and start the AI frame next to the app:

```
VITE_APP_ORIGIN=http://localhost:5173
VITE_AI_FRAME_ORIGIN=http://localhost:5174
```

```bash
npm run dev:ai-frame
```

Then choose a provider in the AI settings inside the app.

### Copilot tests

The Copilot unit tests, model evaluations and their results live in a separate local folder next to this repository, `../ai-benchmark-test`. It reuses this repository's `node_modules` through a link, so install dependencies here and run its commands from there:

| Command (in `../ai-benchmark-test`) | Coverage |
| --- | --- |
| `npm test` | Copilot and generated-algorithm unit tests with mocked providers: orchestration, frame contract, query checks, lifecycle, privacy, results, history, robustness, plan mode, and generated algorithms against igraph. |
| `npm run eval` | Validates fixtures and executable references offline. Set `AI_EVAL_PROVIDER` and `AI_EVAL_MODEL` to run per-case model evaluation. |
| `npm run real` | Checks the endpoint and models, runs the offline checks, then every suite for every model, and files the reports. `npm run real -- --help` lists the options. |
| `npm run compare` | Runs the 11 paired workspace questions, 36 Cypher questions and five dependent workflows for the two pinned Ollama models. |

The evaluation groups questions into built-in algorithm selection (`BA`), Cypher generation (`CY`), custom algorithm generation (`CA`), routing boundaries (`OT01–OT04`), and result requests (`OT05–OT07`). Use `npm run real -- --list` to see the codes or `--cases BA03,CY15,CA02,OT01` to select questions. The main Cypher questions run on three fixed OpenFlights slices. Algorithm tasks use OpenFlights projections and the Zachary karate club network. [Case catalog](docs/AI_EVAL_CASES.md)

Each model writes one JSON report per round under `ai-eval/results/rules-vNN-format-vNN/`, indexed in `ai-eval/results/README.md`. Its category metrics and case records follow execution order across both graph fixtures. Run `npm run review -- <run.json>` to export its review sheet. Fill in the TSV's `manual` and `manual_note` columns and run `npm run review -- <run.json>` to produce the final review report.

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
