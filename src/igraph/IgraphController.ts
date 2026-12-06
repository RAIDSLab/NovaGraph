import { toast } from "sonner";

import { type BellmanFordAToAllResult } from "./algorithms/PathFinding/IgraphBellmanFordAToAll";
import type { BellmanFordAToBResult } from "./algorithms/PathFinding/IgraphBellmanFordAtoB";
import type { BFSResult } from "./algorithms/PathFinding/IgraphBFS";
import type { DFSResult } from "./algorithms/PathFinding/IgraphDFS";
import type { DijkstraAToAllResult } from "./algorithms/PathFinding/IgraphDijkstraAtoAll";
import type { DijkstraAToBResult } from "./algorithms/PathFinding/IgraphDijkstraAtoB";
import type { MSTResult } from "./algorithms/PathFinding/IgraphMST";
import type { RandomWalkResult } from "./algorithms/PathFinding/IgraphRandomWalk";
import type { YenResult } from "./algorithms/PathFinding/IgraphYen";
import type { BetweennessCentralityResult } from "./algorithms/Centrality/IgraphBetweenessCentrality";
import type { ClosenessCentralityResult } from "./algorithms/Centrality/IgraphCloseCentrality";
import type { DegreeCentralityResult } from "./algorithms/Centrality/IgraphDegreeCentrality";
import type { EigenvectorCentralityResult } from "./algorithms/Centrality/IgraphEigenvectorCentrality";
import type { HarmonicCentralityResult } from "./algorithms/Centrality/IgraphHarmonicCentrality";
import type { PageRankResult } from "./algorithms/Centrality/IgraphPageRank";
import type { StrengthCentralityResult } from "./algorithms/Centrality/IgraphStrengthCentrality";
import type { FastGreedyResult } from "./algorithms/Community/IgraphFastGreedy";
import type { KCoreResult } from "./algorithms/Community/IgraphKCore";
import type { LabelPropagationResult } from "./algorithms/Community/IgraphLabelPropagation";
import type { LeidenResult } from "./algorithms/Community/IgraphLeiden";
import type { LocalClusteringCoefficientResult } from "./algorithms/Community/IgraphLocalClusteringCoefficient";
import type { LouvainResult } from "./algorithms/Community/IgraphLouvain";
import type { SCCResult } from "./algorithms/Community/IgraphStronglyConnectedComponents";
import type { TriangleCountResult } from "./algorithms/Community/IgraphTriangles";
import type { WCCResult } from "./algorithms/Community/IgraphWeaklyConnectedComponents";
import type { GraphDiameterResult } from "./algorithms/Misc/IgraphDiameter";
import type { EulerianCircuitResult } from "./algorithms/Misc/IgraphEulerianCircuit";
import type { EulerianPathResult } from "./algorithms/Misc/IgraphEulerianPath";
import type { JaccardSimilarityResult } from "./algorithms/Misc/IgraphJaccardSimilarity";
import type { MissingEdgePredictionResult } from "./algorithms/Misc/IgraphMissingEdgePrediction";
import type { TopologicalSortResult } from "./algorithms/Misc/IgraphTopologicalSort";
import type { VerticesAreAdjacentResult } from "./algorithms/Misc/IgraphVerticesAreAdjacent";
import type { GraphModule, KuzuToIgraphParseResult } from "./types";
import type {
  IgraphWorkerAlgorithmName,
  IgraphWorkerGraphSnapshot,
  IgraphWorkerMessage,
  IgraphWorkerMessageData,
  IgraphWorkerMessageType,
  IgraphWorkerResponse,
  IgraphWorkerSyncGraphResult,
} from "./workers/types";
import {
  emptyBenchmarkTiming,
  mergeWorkerAndT4Timing,
  type BenchmarkTimingBuckets,
  type IgraphWorkerRunAlgorithmResponse,
  type WorkerBenchmarkTiming,
} from "./benchmark-timing";
import {
  compactTransferList,
  parseKuzuToIgraphInput,
  parseTablesToIgraphInput,
  toCompactTopology,
} from "./utils/parseKuzuToIgraphInput";
import { createSyncCoalescer, type SyncCoalescer } from "./utils/syncCoalescer";

import { perfRecord, perfTime } from "~/lib/perf-probe";
import { isMemoryError } from "~/kuzu/services/KuzuDatabaseRecovery";
import type {
  EdgeSchema,
  GraphEdge,
  GraphNode,
  NodeSchema,
} from "~/features/visualizer/types";

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

type GraphSnapshotSource = () => Promise<{
  nodes: GraphNode[];
  edges: GraphEdge[];
  nodeTables: NodeSchema[];
  edgeTables: EdgeSchema[];
}>;

const WORKER_TIMEOUT_MS = 3600_000;

/**
 * Background syncs wait this long for the graph to settle, so a burst of edits
 * costs one sync and none of it lands in the frame that shows the edit.
 */
export const BACKGROUND_SYNC_DELAY_MS = 300;

export class IgraphController {
  private _worker: Worker | null = null;
  private _messageId = 0;
  private _pendingRequests = new Map<number, PendingRequest>();
  private _initializePromise: Promise<void> | null = null;
  private _getKuzuData: GraphSnapshotSource;
  private _getDirection: () => boolean;

  /** Epoch bumps on graph invalidation; stale sync results are ignored. */
  private _graphEpoch = 0;
  /** Large graphs wait here until the user runs an algorithm. */
  private _heldGraphSnapshot: IgraphWorkerGraphSnapshot | null = null;
  private _syncedGraphVersion: string | null = null;
  private _syncCoalescer: SyncCoalescer<IgraphWorkerGraphSnapshot>;
  private _lastBenchmarkTiming: BenchmarkTimingBuckets | null = null;
  private _pendingBackgroundSync: {
    snapshot?: IgraphWorkerGraphSnapshot;
  } | null = null;
  private _backgroundSyncTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(getKuzuData: GraphSnapshotSource, getDirection: () => boolean) {
    this._getDirection = getDirection;
    this._getKuzuData = getKuzuData;
    this._syncCoalescer = createSyncCoalescer({
      run: (snapshot) => this.syncGraph(snapshot),
    });
  }

  static toWorkerSnapshot(snapshot: {
    nodes: GraphNode[];
    edges: GraphEdge[];
    nodeTables: NodeSchema[];
    edgeTables: EdgeSchema[];
  }): IgraphWorkerGraphSnapshot {
    return {
      nodes: snapshot.nodes,
      edges: snapshot.edges,
      nodeTables: snapshot.nodeTables,
      edgeTables: snapshot.edgeTables,
    };
  }

  /** Graph changed in Kuzu/UI; drop worker version so the next run re-syncs. */
  invalidateGraphSync() {
    this._graphEpoch++;
    this._syncedGraphVersion = null;
  }

  /** Keep the snapshot, but do not build the second WASM graph yet. */
  holdGraphSync(snapshot: IgraphWorkerGraphSnapshot) {
    this._cancelBackgroundSync();
    this._heldGraphSnapshot = snapshot;
    this.invalidateGraphSync();
  }

  clearHeldGraphSync() {
    this._heldGraphSnapshot = null;
  }

  private async flushHeldGraphSync() {
    const snapshot = this._heldGraphSnapshot;
    if (!snapshot) return;
    toast.info(
      "This graph is large. Running the algorithm builds a second WASM copy."
    );
    await this.syncGraph(snapshot);
    if (this._heldGraphSnapshot === snapshot) {
      this._heldGraphSnapshot = null;
    }
  }

  /**
   * Push the current graph into the igraph worker (compact topology + WASM rebuild).
   * Prefer passing `graphSnapshot` from the visualizer store to avoid an extra Kuzu copy.
   * Object snapshots are compacted here; TypedArray buffers are transferred to the worker.
   */
  async syncGraph(graphSnapshot?: IgraphWorkerGraphSnapshot): Promise<string> {
    await this.initIgraph();
    const epoch = this._graphEpoch;
    const directed = this._getDirection();
    const snapshot =
      graphSnapshot ??
      (IgraphController.toWorkerSnapshot(
        await this._getKuzuData()
      ) as IgraphWorkerGraphSnapshot);

    const compact = perfTime(
      "igraph.compact",
      () => toCompactTopology(snapshot.nodes, snapshot.edges, directed),
      { nodes: snapshot.nodes.length, edges: snapshot.edges.length }
    );

    const workerStart = performance.now();
    const result = (await this._sendMessage(
      "syncGraph",
      { directed, compact },
      compactTransferList(compact)
    )) as IgraphWorkerSyncGraphResult;
    perfRecord("igraph.workerSync", performance.now() - workerStart);

    if (epoch !== this._graphEpoch) {
      throw new Error("Graph sync was superseded by a newer graph change");
    }

    this._syncedGraphVersion = result.graphVersion;
    return result.graphVersion;
  }

  /**
   * Fire-and-forget background sync after connect or graph edits. Debounced
   * by BACKGROUND_SYNC_DELAY_MS; the latest snapshot wins, and a run that
   * starts first flushes it immediately.
   */
  scheduleBackgroundGraphSync(graphSnapshot?: IgraphWorkerGraphSnapshot) {
    this._pendingBackgroundSync = { snapshot: graphSnapshot };
    if (this._backgroundSyncTimer) clearTimeout(this._backgroundSyncTimer);
    this._backgroundSyncTimer = setTimeout(() => {
      void this._flushBackgroundSync();
    }, BACKGROUND_SYNC_DELAY_MS);
  }

  private _cancelBackgroundSync() {
    if (this._backgroundSyncTimer) clearTimeout(this._backgroundSyncTimer);
    this._backgroundSyncTimer = null;
    this._pendingBackgroundSync = null;
  }

  private async _flushBackgroundSync(): Promise<void> {
    const pending = this._pendingBackgroundSync;
    this._cancelBackgroundSync();
    if (!pending) return;
    try {
      await this._scheduleSync(pending.snapshot);
    } catch (error) {
      console.warn("[IgraphController] Background graph sync failed:", error);
    }
  }

  private async _scheduleSync(
    graphSnapshot?: IgraphWorkerGraphSnapshot
  ): Promise<string | null> {
    return this._syncCoalescer.schedule(graphSnapshot);
  }

  private async _ensureGraphSyncedForRun(): Promise<string> {
    await this._flushBackgroundSync();
    const epoch = this._graphEpoch;

    if (this._syncCoalescer.isInFlight()) {
      await this._scheduleSync();
    }

    if (epoch !== this._graphEpoch) {
      return this._ensureGraphSyncedForRun();
    }

    if (this._syncedGraphVersion) {
      return this._syncedGraphVersion;
    }

    const version = await this._scheduleSync();
    if (!version) {
      return this._ensureGraphSyncedForRun();
    }
    return version;
  }

  private _createWorker(): Worker {
    return new Worker(new URL("./workers/igraph.worker.ts", import.meta.url), {
      type: "module",
    });
  }

  private _handleWorkerError = (error: ErrorEvent) => {
    const message =
      error.message ||
      `Worker error at ${error.filename}:${error.lineno}:${error.colno}`;
    if (isMemoryError(message)) {
      this.releaseWorkerAfterMemoryError(message);
      return;
    }
    this._pendingRequests.forEach((request) => {
      request.reject(new Error(message));
    });
    this._pendingRequests.clear();
    this.invalidateGraphSync();
  };

  private releaseWorkerAfterMemoryError(reason: string) {
    const worker = this._worker;
    this._worker = null;
    this._initializePromise = null;
    this.invalidateGraphSync();
    this._pendingRequests.forEach((request) => {
      request.reject(new Error(reason));
    });
    this._pendingRequests.clear();
    worker?.terminate();
  }

  private async _sendMessage<T extends IgraphWorkerMessageType>(
    type: T,
    data: IgraphWorkerMessageData[T],
    transfer?: Transferable[]
  ): Promise<unknown> {
    this.checkInitialization();
    const worker = this._worker;
    if (!worker) {
      throw new Error("Igraph worker is not initialized");
    }
    return new Promise((resolve, reject) => {
      const id = this._messageId++;
      this._pendingRequests.set(id, { resolve, reject });
      const message = { id, type, data } as IgraphWorkerMessage<T>;
      if (transfer?.length) {
        worker.postMessage(message, transfer);
      } else {
        worker.postMessage(message);
      }

      setTimeout(() => {
        if (this._pendingRequests.has(id)) {
          this._pendingRequests.delete(id);
          reject(new Error(`Igraph operation timed out: ${type}`));
        }
      }, WORKER_TIMEOUT_MS);
    });
  }

  async initIgraph(): Promise<GraphModule | null> {
    if (this._initializePromise) {
      await this._initializePromise;
      return null;
    }

    this._initializePromise = (async () => {
      this._worker = this._createWorker();

      this._worker.onmessage = (event: MessageEvent<IgraphWorkerResponse>) => {
        const { id, data, error } = event.data;
        const pending = this._pendingRequests.get(id);
        if (!pending) return;

        this._pendingRequests.delete(id);
        if (error) {
          pending.reject(new Error(error));
        } else {
          pending.resolve(data);
        }
      };
      this._worker.onerror = this._handleWorkerError;
      this._worker.onmessageerror = () => {
        this._pendingRequests.forEach((request) => {
          request.reject(
            new Error("Igraph worker message deserialization failed")
          );
        });
        this._pendingRequests.clear();
        this.invalidateGraphSync();
      };

      await this._sendMessage("init", {});
    })().catch((error) => {
      this._worker?.terminate();
      this._worker = null;
      this._initializePromise = null;
      this.invalidateGraphSync();
      throw error;
    });

    await this._initializePromise;
    return null;
  }

  async dispose() {
    this._cancelBackgroundSync();
    if (!this._worker) return;
    try {
      await this._sendMessage("dispose", {});
    } finally {
      this._worker.terminate();
      this._worker = null;
      this._initializePromise = null;
      this._pendingRequests.clear();
      this.invalidateGraphSync();
    }
  }

  getIgraphModule(): GraphModule | null {
    return null;
  }

  getSyncedGraphVersion(): string | null {
    return this._syncedGraphVersion;
  }

  getLastBenchmarkTiming(): BenchmarkTimingBuckets | null {
    return this._lastBenchmarkTiming;
  }

  private _unwrapRunAlgorithmResponse(
    data: unknown
  ): IgraphWorkerRunAlgorithmResponse {
    if (
      data &&
      typeof data === "object" &&
      "result" in data &&
      "benchmarkTiming" in data
    ) {
      return data as IgraphWorkerRunAlgorithmResponse;
    }
    const emptyWorker: WorkerBenchmarkTiming = {
      T1_graph_prep_ms: emptyBenchmarkTiming().T1_graph_prep_ms,
      T2_algorithm_core_ms: null,
      T3_result_postprocess_ms: null,
      worker_algorithm_ms: null,
    };
    return { result: data, benchmarkTiming: emptyWorker };
  }

  private async _invokeRunAlgorithm(
    runPayload: IgraphWorkerMessageData["runAlgorithm"]
  ): Promise<unknown> {
    const t4Start = performance.now();
    const raw = await this._sendMessage("runAlgorithm", runPayload);
    const t4Ms = performance.now() - t4Start;
    perfRecord("igraph.run", t4Ms, { algorithm: runPayload.algorithm });
    const { result, benchmarkTiming } = this._unwrapRunAlgorithmResponse(raw);
    this._lastBenchmarkTiming = mergeWorkerAndT4Timing(benchmarkTiming, t4Ms);
    return result;
  }

  private async _runAlgorithm<TResult>(
    algorithm: IgraphWorkerAlgorithmName,
    args: unknown[] = [],
    options?: {
      forceUndirected?: boolean;
      forceDirected?: boolean;
      requiresDirected?: boolean;
    }
  ): Promise<TResult> {
    await this.initIgraph();
    this.checkInitialization();

    const directed = this._getDirection();
    if (options?.requiresDirected && !directed) {
      throw new Error("This algorithm requires a directed graph");
    }

    await this.flushHeldGraphSync();
    let graphVersion = await this._ensureGraphSyncedForRun();

    const runPayload = {
      algorithm,
      args,
      directed,
      forceUndirected: options?.forceUndirected ?? false,
      forceDirected: options?.forceDirected ?? false,
      graphVersion,
    };

    try {
      return (await this._invokeRunAlgorithm(runPayload)) as TResult;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isMemoryError(message)) {
        this.releaseWorkerAfterMemoryError(message);
        throw error;
      }
      if (!message.includes("out of sync")) {
        throw error;
      }

      // Worker lost cache (e.g. after dispose/recreate); resync once with compact topology.
      this.invalidateGraphSync();
      const snapshot = IgraphController.toWorkerSnapshot(
        await this._getKuzuData()
      );
      graphVersion = await this.syncGraph(snapshot);
      return (await this._invokeRunAlgorithm({
        ...runPayload,
        graphVersion,
      })) as TResult;
    }
  }

  private _customGraphs: {
    epoch: number;
    directed: boolean;
    graphs: Map<string, Promise<KuzuToIgraphParseResult>>;
  } | null = null;

  /**
   * The current graph parsed as the igraph worker parses it, on the main
   * thread, for algorithms that run outside igraph (generated ones). Node
   * index i is igraph vertex i; `cosmographIndex` maps it to the store.
   * With `edgeTables`, only those relationship tables and the nodes of
   * their node tables. An edge without a weight counts 1.0 (igraph's own
   * runs count it 0). Cached until the graph or its direction changes.
   */
  customAlgorithmGraph(
    edgeTables?: readonly string[]
  ): Promise<KuzuToIgraphParseResult> {
    const directed = this._getDirection();
    let cache = this._customGraphs;
    if (
      !cache ||
      cache.epoch !== this._graphEpoch ||
      cache.directed !== directed
    ) {
      cache = { epoch: this._graphEpoch, directed, graphs: new Map() };
      this._customGraphs = cache;
    }
    const key = edgeTables?.length ? [...edgeTables].sort().join("\n") : "";
    const cached = cache.graphs.get(key);
    if (cached) return cached;
    const graph = this._getKuzuData().then((snapshot) =>
      edgeTables?.length
        ? parseTablesToIgraphInput(snapshot, edgeTables, directed)
        : parseKuzuToIgraphInput(snapshot.nodes, snapshot.edges, directed, {
            missingWeight: 1,
          })
    );
    cache.graphs.set(key, graph);
    const graphs = cache.graphs;
    graph.catch(() => {
      if (graphs.get(key) === graph) graphs.delete(key);
    });
    return graph;
  }

  // ==========================================
  // TRAVERSAL & CONNECTIVITY ALGORITHMS
  // ==========================================

  async bfs(kuzuSourceID: string): Promise<BFSResult> {
    return this._runAlgorithm<BFSResult>("bfs", [kuzuSourceID]);
  }

  async dfs(kuzuSourceID: string): Promise<DFSResult> {
    return this._runAlgorithm<DFSResult>("dfs", [kuzuSourceID]);
  }

  async stronglyConnectedComponents(): Promise<SCCResult> {
    return this._runAlgorithm<SCCResult>("stronglyConnectedComponents", [], {
      requiresDirected: true,
    });
  }

  async weaklyConnectedComponents(): Promise<WCCResult> {
    return this._runAlgorithm<WCCResult>("weaklyConnectedComponents");
  }

  async verticesAreAdjacent(
    source: string,
    target: string
  ): Promise<VerticesAreAdjacentResult> {
    return this._runAlgorithm<VerticesAreAdjacentResult>(
      "verticesAreAdjacent",
      [source, target]
    );
  }

  async topologicalSort(): Promise<TopologicalSortResult> {
    return this._runAlgorithm<TopologicalSortResult>("topologicalSort", [], {
      requiresDirected: true,
    });
  }

  // ==========================================
  // PATH & REACHABILITY ALGORITHMS
  // ==========================================

  async dijkstraAToB(start: string, end: string): Promise<DijkstraAToBResult> {
    return this._runAlgorithm<DijkstraAToBResult>("dijkstraAToB", [start, end]);
  }

  async dijkstraAToAll(start: string): Promise<DijkstraAToAllResult> {
    return this._runAlgorithm<DijkstraAToAllResult>("dijkstraAToAll", [start]);
  }

  async bellmanFordAToB(
    start: string,
    end: string
  ): Promise<BellmanFordAToBResult> {
    return this._runAlgorithm<BellmanFordAToBResult>("bellmanFordAToB", [
      start,
      end,
    ]);
  }

  async bellmanFordAToAll(start: string): Promise<BellmanFordAToAllResult> {
    return this._runAlgorithm<BellmanFordAToAllResult>("bellmanFordAToAll", [
      start,
    ]);
  }

  async randomWalk(start: string, steps: number): Promise<RandomWalkResult> {
    return this._runAlgorithm<RandomWalkResult>("randomWalk", [start, steps]);
  }

  async yenKShortestPaths(
    start: string,
    end: string,
    k: number
  ): Promise<YenResult> {
    return this._runAlgorithm<YenResult>("yenKShortestPaths", [start, end, k]);
  }

  async minimumSpanningTree(): Promise<MSTResult> {
    return this._runAlgorithm<MSTResult>("minimumSpanningTree", [], {
      forceUndirected: true,
    });
  }

  async graphDiameter(): Promise<GraphDiameterResult> {
    return this._runAlgorithm<GraphDiameterResult>("graphDiameter");
  }

  async eulerianPath(): Promise<EulerianPathResult> {
    return this._runAlgorithm<EulerianPathResult>("eulerianPath");
  }

  async eulerianCircuit(): Promise<EulerianCircuitResult> {
    return this._runAlgorithm<EulerianCircuitResult>("eulerianCircuit");
  }

  // ==========================================
  // CENTRALITY ALGORITHMS
  // ==========================================

  async betweennessCentrality(): Promise<BetweennessCentralityResult> {
    return this._runAlgorithm<BetweennessCentralityResult>(
      "betweennessCentrality"
    );
  }

  async closenessCentrality(): Promise<ClosenessCentralityResult> {
    return this._runAlgorithm<ClosenessCentralityResult>("closenessCentrality");
  }

  async degreeCentrality(): Promise<DegreeCentralityResult> {
    return this._runAlgorithm<DegreeCentralityResult>("degreeCentrality");
  }

  async eigenvectorCentrality(): Promise<EigenvectorCentralityResult> {
    return this._runAlgorithm<EigenvectorCentralityResult>(
      "eigenvectorCentrality"
    );
  }

  async harmonicCentrality(): Promise<HarmonicCentralityResult> {
    return this._runAlgorithm<HarmonicCentralityResult>("harmonicCentrality");
  }

  async strengthCentrality(): Promise<StrengthCentralityResult> {
    return this._runAlgorithm<StrengthCentralityResult>("strengthCentrality");
  }

  async pageRank(damping: number): Promise<PageRankResult> {
    // PageRank is well-defined on undirected graphs (each edge = two arcs).
    return this._runAlgorithm<PageRankResult>("pageRank", [damping]);
  }

  // ==========================================
  // COMMUNITY DETECTION ALGORITHMS
  // ==========================================

  async louvainCommunities(resolution: number): Promise<LouvainResult> {
    return this._runAlgorithm<LouvainResult>(
      "louvainCommunities",
      [resolution],
      {
        forceUndirected: true,
      }
    );
  }

  async leidenCommunities(resolution: number): Promise<LeidenResult> {
    return this._runAlgorithm<LeidenResult>("leidenCommunities", [resolution], {
      forceUndirected: true,
    });
  }

  async fastGreedyCommunities(): Promise<FastGreedyResult> {
    return this._runAlgorithm<FastGreedyResult>("fastGreedyCommunities", [], {
      forceUndirected: true,
    });
  }

  async labelPropagation(): Promise<LabelPropagationResult> {
    return this._runAlgorithm<LabelPropagationResult>("labelPropagation", [], {
      forceUndirected: true,
    });
  }

  async localClusteringCoefficient(): Promise<LocalClusteringCoefficientResult> {
    return this._runAlgorithm<LocalClusteringCoefficientResult>(
      "localClusteringCoefficient",
      [],
      { forceUndirected: true }
    );
  }

  async kCore(k: number): Promise<KCoreResult> {
    return this._runAlgorithm<KCoreResult>("kCore", [k], {
      forceUndirected: true,
    });
  }

  async triangles(): Promise<TriangleCountResult> {
    return this._runAlgorithm<TriangleCountResult>("triangles", [], {
      forceUndirected: true,
    });
  }

  // ==========================================
  // SIMILARITY & MATCHING ALGORITHMS
  // ==========================================

  async jaccardSimilarity(nodes: string[]): Promise<JaccardSimilarityResult> {
    return this._runAlgorithm<JaccardSimilarityResult>("jaccardSimilarity", [
      nodes,
    ]);
  }

  async missingEdgePrediction(
    sampleSize: number,
    numBins: number
  ): Promise<MissingEdgePredictionResult> {
    return this._runAlgorithm<MissingEdgePredictionResult>(
      "missingEdgePrediction",
      [sampleSize, numBins],
      { forceUndirected: true }
    );
  }

  protected checkInitialization() {
    if (!this._worker) {
      throw new Error("Igraph worker is not initialized");
    }
  }
}
