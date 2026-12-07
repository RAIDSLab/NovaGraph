import {
  action,
  computed,
  makeObservable,
  observable,
  runInAction,
} from "mobx";
import { toast } from "sonner";

import { shouldDeferIgraphSync } from "./scale-budget";
import {
  isAlgorithmVisualizationResult,
  isEdgeSchema,
  isNodeSchema,
  type EdgeSchema,
  type GraphDatabase,
  type GraphEdge,
  type GraphNode,
  type GraphSnapshotState,
  type NodeSchema,
  type VisualizationResponse,
} from "./types";
import {
  DEFAULT_GRAPH_RENDER_SETTINGS,
  GRAVITY,
  NODE_SIZE_SCALE,
  type Gravity,
  type GraphRenderSettings,
  type LinkVisibilityDistanceRange,
  type NodeSizeScale,
} from "./renderer/constant";
import type { AlgorithmRunSummary } from "./compare/run-summary";
import { summarizeAlgorithmResult } from "./compare/run-summary";
import type {
  BaseGraphAlgorithm,
  BaseGraphAlgorithmResult,
  GraphAlgorithmResult,
} from "./algorithms/implementations";
import type { LayerSliceState } from "./layer-slice";
import { shouldBumpGraphRevision } from "./graph-revision";
import { buildDemoGraphQueries, DEMO_DATABASE_NAME } from "./demo-graph";

import { controller } from "~/MainController";
import { perfTime, perfTimeAsync } from "~/lib/perf-probe";
import type { AlgorithmDraft } from "~/features/custom-algorithms/draft-tool";
import type { OutputKind } from "~/features/custom-algorithms/contract";

export type PreviousAlgorithmRun = {
  algorithm: BaseGraphAlgorithm;
  title: string;
  /** Inputs the run was invoked with, so equal-titled runs stay distinguishable. */
  paramLabel: string;
  /** Graph state the run was computed against; a mismatch makes a diff misleading. */
  graphRevision: number;
  /** Compact scores or membership. Output tables and color maps are not retained. */
  summary: AlgorithmRunSummary;
};

/** Baselines older than this are dropped, keeping the picker short. */
export const MAX_RUN_HISTORY = 5;

/** AssemblyScript algorithm the Code tab holds for review and compile. */
export type AlgorithmEditorState = {
  code: string;
  name: string;
  output: OutputKind;
  /** Present when the draft came from AI assist; cleared on manual edits of meta. */
  ai?: {
    turnId: string;
    draft: AlgorithmDraft;
    reason: string;
  };
};

export const emptyAlgorithmEditor = (): AlgorithmEditorState => ({
  code: "",
  name: "",
  output: "node-scores",
});

export type DatabaseDrawerState = {
  /** Kuzu Cypher / CLI in the Cypher tab. */
  cypher: string;
  /** Custom AssemblyScript algorithm in the Code tab. */
  algorithm: AlgorithmEditorState;
  activeAlgorithm: BaseGraphAlgorithm | null;
  activeResponse: VisualizationResponse | null;
  /** Travels with the active run into `runHistory` once it is superseded. */
  activeParamLabel: string;
  activeGraphRevision: number;
  /** Kuzu ids parallel to the active run's dense arrays, captured at commit. */
  activeNodeIds: string[];
  layerSlice: LayerSliceState | null;
  /** Most recent first. */
  runHistory: PreviousAlgorithmRun[];
  baselineIndex: number;
  diffHighlight: boolean;
};

/**
 * Each field is observable, but values are stored by reference: algorithm
 * responses and score arrays can hold one entry per node, and deep proxies
 * over them cost far more than the data itself. Replace fields, never mutate.
 */
export const emptyDrawerState = (): DatabaseDrawerState =>
  observable(createDrawerState(), {}, { deep: false });

const createDrawerState = (): DatabaseDrawerState => ({
  cypher: "",
  algorithm: emptyAlgorithmEditor(),
  activeAlgorithm: null,
  activeResponse: null,
  activeParamLabel: "",
  activeGraphRevision: 0,
  activeNodeIds: [],
  layerSlice: null,
  runHistory: [],
  baselineIndex: 0,
  diffHighlight: false,
});

export type InitializedVisualizerStore = VisualizerStore & {
  database: NonNullable<VisualizerStore["database"]>;
};

/**
 * UI graph state owner. After any graph topology change, call
 * `controller.notifyIgraphGraphChanged(snapshot?)` from this store only.
 */
/** How a query run requested by AI assist ended. */
export type CodeRunResult = { ok: true } | { ok: false; message: string };

export default class VisualizerStore {
  // CONSTRUCTORS
  constructor() {
    makeObservable(this, {
      // The graph is replaced wholesale on every change; deep proxies over
      // every node and edge cost seconds and >1 GB on 100k-node graphs.
      database: observable.ref,
      databases: observable,
      gravity: observable,
      nodeSizeScale: observable,
      largeGraphEdgeThreshold: observable,
      defaultShowDynamicLabels: observable,
      linkVisibilityDistanceNear: observable,
      linkVisibilityDistanceFar: observable,
      simulationDecay: observable,
      autoPauseOnSimulationEnd: observable,
      linkVisibilityDistanceRange: computed,
      graphRenderSettings: computed,
      // Values are already observable (see emptyDrawerState); keep them as-is.
      databaseDrawerStateMap: observable.shallow,
      graphRevisionMap: observable,
      graphRevision: computed,
      initialize: action,
      cleanup: action,
      setDatabase: action,
      setGraphState: action,
      addAndSetDatabase: action,
      addDatabase: action,
      switchDatabase: action,
      deleteDatabase: action,
      setGravity: action,
      setNodeSizeScale: action,
      setLargeGraphEdgeThreshold: action,
      setDefaultShowDynamicLabels: action,
      setLinkVisibilityDistanceRange: action,
      setSimulationDecay: action,
      setAutoPauseOnSimulationEnd: action,
      resetGraphRenderSettings: action,
      setCypher: action,
      cypherDraftRevision: observable,
      applyCypherDraft: action,
      setAlgorithmCode: action,
      setAlgorithmMeta: action,
      algorithmDraftRevision: observable,
      applyAlgorithmDraft: action,
      codeRunRequest: observable.ref,
      requestCodeRun: action,
      takeCodeRunRequest: action,
      setActiveAlgorithm: action,
      setActiveResponse: action,
      commitAlgorithmRun: action,
      setBaselineIndex: action,
      setDiffHighlight: action,
      setLayerSlice: action,
      clearLayerSlice: action,
      setLayerSliceIndex: action,
    });
  }

  // OBSERVABLES
  controller = controller;
  database: GraphDatabase | null = null; // Currently active database
  databases: string[] = []; // List of database options available
  gravity: Gravity = GRAVITY.ZERO_GRAVITY;
  nodeSizeScale: NodeSizeScale = NODE_SIZE_SCALE.MEDIUM;
  largeGraphEdgeThreshold =
    DEFAULT_GRAPH_RENDER_SETTINGS.largeGraphEdgeThreshold;
  defaultShowDynamicLabels =
    DEFAULT_GRAPH_RENDER_SETTINGS.defaultShowDynamicLabels;
  linkVisibilityDistanceNear =
    DEFAULT_GRAPH_RENDER_SETTINGS.linkVisibilityDistanceRange[0];
  linkVisibilityDistanceFar =
    DEFAULT_GRAPH_RENDER_SETTINGS.linkVisibilityDistanceRange[1];
  simulationDecay = DEFAULT_GRAPH_RENDER_SETTINGS.simulationDecay;
  autoPauseOnSimulationEnd =
    DEFAULT_GRAPH_RENDER_SETTINGS.autoPauseOnSimulationEnd;
  databaseDrawerStateMap: Record<string, DatabaseDrawerState> = {};
  /**
   * Per-database edit counter, bumped whenever a graph's topology is replaced.
   * Algorithm runs record the value they saw, so a comparison spanning an edit
   * can be flagged instead of being read as an algorithm difference. Kept per
   * database rather than global so that merely switching databases — which
   * edits nothing — does not invalidate a database's own baselines.
   */
  graphRevisionMap: Record<string, number> = {};

  // ACTIONS
  initialize = async () => {
    // Initialize Kuzu controller
    await this.controller.initSystem();

    // Set up recovery callback for persistent async mode to auto-refresh database list
    if (
      this.controller.db &&
      typeof (this.controller.db as any).setRecoveryCallback === "function"
    ) {
      (this.controller.db as any).setRecoveryCallback(
        (info: {
          failedDatabase: string;
          switchedToDatabase: string;
          reason: string;
        }) => {
          console.log(
            `[VisualizerStore] Database recovery: ${info.failedDatabase} -> ${info.switchedToDatabase}`
          );
          // Show error notification after successfully connecting to the new database
          toast.error(
            `Database error: switched from "${info.failedDatabase}" to "${info.switchedToDatabase}"`,
            {
              description: info.reason,
              duration: 7000,
            }
          );
          // Refresh database list and current database when database is switched due to failure
          this.refreshDatabaseList();
        }
      );
    }

    // Also listen for custom events in case callback is not set
    if (typeof window !== "undefined") {
      window.addEventListener("kuzu-database-switched", ((
        event: CustomEvent
      ) => {
        const detail = event.detail as {
          failedDatabase: string;
          switchedToDatabase: string;
          reason: string;
        };
        if (detail) {
          // Show error notification after successfully connecting to the new database
          toast.error(
            `Database error: switched from "${detail.failedDatabase}" to "${detail.switchedToDatabase}"`,
            {
              description: detail.reason,
              duration: 7000,
            }
          );
        }
        this.refreshDatabaseList();
      }) as EventListener);
    }

    await this.seedDemoGraphIfEmpty();

    const [rawGraph, rawDatabases, rawCurrentDatabaseName] = await Promise.all([
      this.controller.db.snapshotGraphState(),
      this.controller.db.listDatabases().catch(() => [] as string[]), // defaults to empty databases if error (now filters problematic databases)
      this.controller.db.getCurrentDatabaseName().catch(() => null), // defaults to null if error
    ]);

    // Define graph snapshot state
    const graphSnapshotState: GraphSnapshotState = {
      nodes: rawGraph?.nodes ?? [],
      edges: rawGraph?.edges ?? [],
      nodeTables: rawGraph?.nodeTables ?? [],
      edgeTables: rawGraph?.edgeTables ?? [],
      directed: rawGraph?.directed ?? true,
    };

    const currentDatabaseName =
      rawCurrentDatabaseName ?? rawDatabases[0] ?? null;

    const databases = this.buildDatabases([
      ...rawDatabases,
      currentDatabaseName,
    ]);
    databases.forEach((dbName) => {
      this.databaseDrawerStateMap[dbName] = emptyDrawerState();
    });

    const graph = this.buildGraphFromSnapshotState(graphSnapshotState);

    runInAction(() => {
      this.databases = databases;
      if (currentDatabaseName) {
        this.database = {
          name: currentDatabaseName,
          persistent:
            this.controller.db.isDatabasePersistent(currentDatabaseName),
          graph,
        };
      } else {
        this.database = null;
      }
    });

    if (currentDatabaseName) {
      this.publishIgraphGraph(graphSnapshotState);
    }
  };

  /**
   * Populate the `default` database with a small demo graph when it has no
   * schema yet (first launch, or after `default` was recreated). Failures are
   * logged and ignored so they never block app start-up.
   */
  private seedDemoGraphIfEmpty = async () => {
    try {
      const currentName = await this.controller.db
        .getCurrentDatabaseName()
        .catch(() => null);
      if (currentName !== DEMO_DATABASE_NAME) return;
      if (!this.controller.db.isDatabasePersistent(currentName)) return;

      const snapshot = await this.controller.db.snapshotGraphState();
      const isEmpty =
        (snapshot?.nodeTables?.length ?? 0) === 0 &&
        (snapshot?.edgeTables?.length ?? 0) === 0;
      if (!isEmpty) return;

      for (const query of buildDemoGraphQueries()) {
        const result = await this.controller.db.executeQuery(query);
        if ((result as { success?: boolean } | undefined)?.success === false) {
          console.warn(
            "[VisualizerStore] Demo graph seed query failed:",
            query,
            JSON.stringify((result as any).failedQueries)
          );
          return;
        }
      }
    } catch (err) {
      console.warn("[VisualizerStore] Failed to seed demo graph:", err);
    }
  };

  cleanup = () => {
    // this.controller.cleanup();
  };

  setDatabase = (database: GraphDatabase) => {
    this.database = database;
  };

  /**
   * Replace the current graph with `snapshot`. `edited: false` says the
   * graph itself did not change (a read-only query returns the same graph):
   * the edit counter stays, so results computed before it stay current.
   */
  setGraphState = (
    snapshot: GraphSnapshotState,
    options: { edited?: boolean } = {}
  ) => {
    this.checkInitialization();

    const graph = this.buildGraphFromSnapshotState({
      ...snapshot,
      // When the caller gives no direction, keep the current graph's, so an
      // undirected graph is not reset to directed by mistake.
      directed: snapshot.directed ?? this.database?.graph.directed ?? true,
    });

    perfTime("store.commit", () =>
      runInAction(() => {
        this.database = {
          ...this.database,
          graph,
        };
        if (options.edited !== false) this.bumpGraphRevision();
      })
    );

    this.publishIgraphGraph({
      nodes: snapshot.nodes,
      edges: snapshot.edges,
      nodeTables: snapshot.nodeTables,
      edgeTables: snapshot.edgeTables,
      directed: snapshot.directed ?? this.database.graph.directed,
    });
  };

  addAndSetDatabase = (
    name: string,
    snapshot: GraphSnapshotState,
    persistent: boolean = true
  ) => {
    const graph = this.buildGraphFromSnapshotState({
      nodes: snapshot?.nodes ?? [],
      edges: snapshot?.edges ?? [],
      nodeTables: snapshot?.nodeTables ?? [],
      edgeTables: snapshot?.edgeTables ?? [],
      directed: snapshot?.directed ?? true,
    });
    perfTime("store.commit", () =>
      runInAction(() => {
        this.database = {
          name,
          persistent,
          graph,
        };
        this.addDatabase(name);
        this.bumpGraphRevision();
      })
    );

    this.publishIgraphGraph({
      nodes: snapshot?.nodes ?? [],
      edges: snapshot?.edges ?? [],
      nodeTables: snapshot?.nodeTables ?? [],
      edgeTables: snapshot?.edgeTables ?? [],
      directed: snapshot?.directed ?? true,
    });
  };

  addDatabase = (database: string) => {
    runInAction(() => {
      this.databases = this.buildDatabases([...this.databases, database]);
      this.databaseDrawerStateMap[database] = emptyDrawerState();
    });
  };

  /**
   * Asked before the current workspace is left (switch, import, delete).
   * AI assist registers it so a question about this workspace is not
   * silently cut off; without it, leaving is always allowed.
   */
  private leaveGuard: (() => Promise<boolean>) | null = null;

  setLeaveGuard = (guard: (() => Promise<boolean>) | null) => {
    this.leaveGuard = guard;
  };

  /** Told after a workspace is deleted (AI assist deletes its conversations). */
  private databaseDeleted: ((name: string) => void) | null = null;

  setDatabaseDeletedHandler = (handler: ((name: string) => void) | null) => {
    this.databaseDeleted = handler;
  };

  /** True when the current workspace may be left now. */
  confirmLeave = async (): Promise<boolean> =>
    this.leaveGuard ? this.leaveGuard() : true;

  switchDatabase = async (name: string) => {
    if (name !== this.database?.name && !(await this.confirmLeave())) return;
    await perfTimeAsync("kuzu.connect", () =>
      this.controller.db.connectToDatabase(name)
    );

    // Define graph state of new database
    const rawGraph = await perfTimeAsync("kuzu.snapshot", () =>
      this.controller.db.snapshotGraphState()
    );
    const graph = this.buildGraphFromSnapshotState({
      nodes: rawGraph?.nodes ?? [],
      edges: rawGraph?.edges ?? [],
      nodeTables: rawGraph?.nodeTables ?? [],
      edgeTables: rawGraph?.edgeTables ?? [],
      directed: rawGraph?.directed ?? true,
    });

    // Refresh database list to ensure it's up to date (filters out problematic databases)
    const updatedDatabases = await this.controller.db
      .listDatabases()
      .catch(() => [] as string[]);
    const currentDatabaseName = await this.controller.db
      .getCurrentDatabaseName()
      .catch(() => null);

    const graphSnapshotState: GraphSnapshotState = {
      nodes: rawGraph?.nodes ?? [],
      edges: rawGraph?.edges ?? [],
      nodeTables: rawGraph?.nodeTables ?? [],
      edgeTables: rawGraph?.edgeTables ?? [],
      directed: rawGraph?.directed ?? true,
    };

    perfTime("store.commit", () =>
      runInAction(() => {
        // Update database list
        this.databases = this.buildDatabases([
          ...updatedDatabases,
          currentDatabaseName,
        ]);

        // Switching does not edit either graph, so the revision is left alone;
        // the target database keeps whatever count its own edits produced.
        this.database = {
          name,
          persistent: this.controller.db.isDatabasePersistent(name),
          graph,
        };
      })
    );

    this.publishIgraphGraph(graphSnapshotState);
  };

  refreshDatabaseList = async () => {
    try {
      const [updatedDatabases, currentDatabaseName, rawGraph] =
        await Promise.all([
          this.controller.db.listDatabases().catch(() => [] as string[]),
          this.controller.db.getCurrentDatabaseName().catch(() => null),
          this.controller.db.snapshotGraphState().catch(() => null),
        ]);

      const graphSnapshotState: GraphSnapshotState = {
        nodes: rawGraph?.nodes ?? [],
        edges: rawGraph?.edges ?? [],
        nodeTables: rawGraph?.nodeTables ?? [],
        edgeTables: rawGraph?.edgeTables ?? [],
        directed: rawGraph?.directed ?? true,
      };

      const graph = this.buildGraphFromSnapshotState(graphSnapshotState);

      // Periodic refresh is not an edit. Switching databases is not an edit
      // either — only a same-database topology change should increment.
      const shouldBump = shouldBumpGraphRevision({
        previousDatabaseName: this.database?.name,
        nextDatabaseName: currentDatabaseName,
        previousNodeCount: this.database?.graph.nodes.length ?? -1,
        previousEdgeCount: this.database?.graph.edges.length ?? -1,
        nextNodeCount: graph.nodes.length,
        nextEdgeCount: graph.edges.length,
      });

      runInAction(() => {
        // Update database list
        this.databases = this.buildDatabases([
          ...updatedDatabases,
          currentDatabaseName,
        ]);

        if (shouldBump) {
          this.bumpGraphRevision();
        }

        // Update current database if it changed
        if (currentDatabaseName) {
          this.database = {
            name: currentDatabaseName,
            persistent:
              this.controller.db.isDatabasePersistent(currentDatabaseName),
            graph,
          };
        } else {
          this.database = null;
        }
      });

      if (currentDatabaseName && rawGraph) {
        this.publishIgraphGraph(graphSnapshotState);
      }
    } catch (error) {
      console.warn("[VisualizerStore] Failed to refresh database list:", error);
    }
  };

  deleteDatabase = async (name: string) => {
    this.checkInitialization();
    if (name === this.database?.name && !(await this.confirmLeave())) return;

    await this.controller.db.deleteDatabase(name);
    this.databaseDeleted?.(name);

    // Refresh database list after deletion
    await this.refreshDatabaseList();
    runInAction(() => {
      this.databases = this.databases.filter(
        (databaseName) => databaseName !== name
      );
      delete this.databaseDrawerStateMap[name];
      delete this.graphRevisionMap[name];
    });
  };

  setGravity = (gravity: Gravity) => {
    this.gravity = gravity;
  };

  setNodeSizeScale = (nodeSizeScale: NodeSizeScale) => {
    this.nodeSizeScale = nodeSizeScale;
  };

  get linkVisibilityDistanceRange(): LinkVisibilityDistanceRange {
    return [this.linkVisibilityDistanceNear, this.linkVisibilityDistanceFar];
  }

  /** Edit counter for the database currently open. */
  get graphRevision(): number {
    if (this.database == null) return 0;
    return this.graphRevisionMap[this.database.name] ?? 0;
  }

  get graphRenderSettings(): GraphRenderSettings {
    return {
      largeGraphEdgeThreshold: this.largeGraphEdgeThreshold,
      defaultShowDynamicLabels: this.defaultShowDynamicLabels,
      linkVisibilityDistanceRange: this.linkVisibilityDistanceRange,
      simulationDecay: this.simulationDecay,
      autoPauseOnSimulationEnd: this.autoPauseOnSimulationEnd,
    };
  }

  setLargeGraphEdgeThreshold = (value: number) => {
    this.largeGraphEdgeThreshold = Math.max(0, Math.floor(value));
  };

  setDefaultShowDynamicLabels = (value: boolean) => {
    this.defaultShowDynamicLabels = value;
  };

  setLinkVisibilityDistanceRange = (near: number, far: number) => {
    const n = Math.max(0, Math.floor(near));
    const f = Math.max(0, Math.floor(far));
    if (n >= f) {
      this.linkVisibilityDistanceNear = n;
      this.linkVisibilityDistanceFar = n + 1;
      return;
    }
    this.linkVisibilityDistanceNear = n;
    this.linkVisibilityDistanceFar = f;
  };

  setSimulationDecay = (value: number) => {
    this.simulationDecay = Math.min(200_000, Math.max(100, Math.floor(value)));
  };

  setAutoPauseOnSimulationEnd = (value: boolean) => {
    this.autoPauseOnSimulationEnd = value;
  };

  resetGraphRenderSettings = () => {
    const d = DEFAULT_GRAPH_RENDER_SETTINGS;
    this.largeGraphEdgeThreshold = d.largeGraphEdgeThreshold;
    this.defaultShowDynamicLabels = d.defaultShowDynamicLabels;
    this.linkVisibilityDistanceNear = d.linkVisibilityDistanceRange[0];
    this.linkVisibilityDistanceFar = d.linkVisibilityDistanceRange[1];
    this.simulationDecay = d.simulationDecay;
    this.autoPauseOnSimulationEnd = d.autoPauseOnSimulationEnd;
  };

  setCypher = (cypher: string) => {
    if (this.database == null) return;
    this.databaseDrawerStateMap[this.database.name].cypher = cypher;
  };

  /** Bumped by `applyCypherDraft` so the drawer can bring the Cypher tab forward. */
  cypherDraftRevision = 0;

  /**
   * Put a query written outside the editor (AI assist) into it and ask the
   * drawer to show it. The query is not run.
   */
  applyCypherDraft = (cypher: string) => {
    this.setCypher(cypher);
    this.cypherDraftRevision += 1;
  };

  setAlgorithmCode = (code: string) => {
    if (this.database == null) return;
    this.databaseDrawerStateMap[this.database.name].algorithm = {
      ...this.databaseDrawerStateMap[this.database.name].algorithm,
      code,
    };
  };

  setAlgorithmMeta = (meta: { name?: string; output?: OutputKind }) => {
    if (this.database == null) return;
    const current = this.databaseDrawerStateMap[this.database.name].algorithm;
    this.databaseDrawerStateMap[this.database.name].algorithm = {
      ...current,
      ...(meta.name !== undefined ? { name: meta.name } : {}),
      ...(meta.output !== undefined ? { output: meta.output } : {}),
    };
  };

  /** Bumped by `applyAlgorithmDraft` so the drawer can bring the Code tab forward. */
  algorithmDraftRevision = 0;

  /**
   * Put an algorithm written outside the editor (AI assist) into the Code tab.
   * It is not compiled or run.
   */
  applyAlgorithmDraft = (
    draft: AlgorithmDraft,
    turnId: string,
    reason = ""
  ) => {
    if (this.database == null) return;
    this.databaseDrawerStateMap[this.database.name].algorithm = {
      code: draft.code,
      name: draft.manifest.name,
      output: draft.manifest.output,
      ai: {
        turnId,
        draft,
        reason: reason || draft.reason || draft.explanation || "",
      },
    };
    this.algorithmDraftRevision += 1;
  };

  /**
   * A query to run as the editor's Run button does: a step of a plan the
   * user approved in AI assist. The drawer carries it out and reports back.
   */
  codeRunRequest: {
    id: number;
    query: string;
    done: (result: CodeRunResult) => void;
  } | null = null;
  private codeRunCount = 0;

  requestCodeRun = (query: string): Promise<CodeRunResult> =>
    new Promise((done) => {
      this.setCypher(query);
      this.codeRunRequest = { id: ++this.codeRunCount, query, done };
    });

  /** The drawer takes the request it is about to run. */
  takeCodeRunRequest = () => {
    const request = this.codeRunRequest;
    this.codeRunRequest = null;
    return request;
  };

  setActiveAlgorithm = (activeAlgorithm: BaseGraphAlgorithm | null) => {
    if (this.database == null) return;
    this.databaseDrawerStateMap[this.database.name].activeAlgorithm =
      activeAlgorithm;
  };

  setActiveResponse = (activeResponse: VisualizationResponse | null) => {
    if (this.database == null) return;
    const drawer = this.databaseDrawerStateMap[this.database.name];
    drawer.activeResponse = activeResponse;
    drawer.layerSlice = null;
    drawer.diffHighlight = false;
    // Queries (and clears) are not part of algorithm compare history.
    if (
      activeResponse == null ||
      !isAlgorithmVisualizationResult(activeResponse)
    ) {
      drawer.runHistory = [];
      drawer.baselineIndex = 0;
      drawer.activeNodeIds = [];
    }
  };

  /** Push the current algorithm result onto the baseline history, then set the new run. */
  commitAlgorithmRun = (
    algorithm: BaseGraphAlgorithm,
    response: BaseGraphAlgorithmResult,
    paramLabel = ""
  ) => {
    if (this.database == null) return;
    const drawer = this.databaseDrawerStateMap[this.database.name];
    const nodeIds = this.nodeIdsOf(this.database.graph.nodes);

    if (
      drawer.activeAlgorithm &&
      drawer.activeResponse &&
      isAlgorithmVisualizationResult(drawer.activeResponse) &&
      "data" in drawer.activeResponse
    ) {
      drawer.runHistory = [
        {
          algorithm: drawer.activeAlgorithm,
          title: drawer.activeAlgorithm.title,
          paramLabel: drawer.activeParamLabel,
          graphRevision: drawer.activeGraphRevision,
          summary: summarizeAlgorithmResult(
            drawer.activeResponse as GraphAlgorithmResult,
            drawer.activeNodeIds
          ),
        },
        ...drawer.runHistory,
      ].slice(0, MAX_RUN_HISTORY);
      drawer.baselineIndex = 0;
    }

    drawer.activeAlgorithm = algorithm;
    drawer.activeResponse = response;
    drawer.activeParamLabel = paramLabel;
    drawer.activeGraphRevision = this.graphRevision;
    drawer.activeNodeIds = nodeIds;
    drawer.layerSlice = null;
    drawer.diffHighlight = false;
  };

  /** Node ids per graph array; runs on an unchanged graph reuse one list. */
  private nodeIdsCache = new WeakMap<GraphNode[], string[]>();

  private nodeIdsOf(nodes: GraphNode[]): string[] {
    let ids = this.nodeIdsCache.get(nodes);
    if (!ids) {
      ids = nodes.map((node) => node.id);
      this.nodeIdsCache.set(nodes, ids);
    }
    return ids;
  }

  private bumpGraphRevision = () => {
    if (this.database == null) return;
    const name = this.database.name;
    this.graphRevisionMap[name] = (this.graphRevisionMap[name] ?? 0) + 1;
  };

  setBaselineIndex = (index: number) => {
    if (this.database == null) return;
    const drawer = this.databaseDrawerStateMap[this.database.name];
    if (index < 0 || index >= drawer.runHistory.length) return;
    drawer.baselineIndex = index;
  };

  setDiffHighlight = (active: boolean) => {
    if (this.database == null) return;
    const drawer = this.databaseDrawerStateMap[this.database.name];
    drawer.diffHighlight = active;
    // The diff overlay composites onto the algorithm colours, but layer slice
    // replaces them outright, so the two cannot be shown at once.
    if (active) drawer.layerSlice = null;
  };

  setLayerSlice = (layerSlice: LayerSliceState | null) => {
    if (this.database == null) return;
    const drawer = this.databaseDrawerStateMap[this.database.name];
    drawer.layerSlice = layerSlice;
    if (layerSlice?.active) drawer.diffHighlight = false;
  };

  clearLayerSlice = () => {
    if (this.database == null) return;
    this.databaseDrawerStateMap[this.database.name].layerSlice = null;
  };

  setLayerSliceIndex = (currentIndex: number) => {
    if (this.database == null) return;
    const slice = this.databaseDrawerStateMap[this.database.name].layerSlice;
    if (!slice || !slice.active || slice.steps.length === 0) return;
    const clamped = Math.min(Math.max(currentIndex, 0), slice.steps.length - 1);
    this.databaseDrawerStateMap[this.database.name].layerSlice = {
      ...slice,
      currentIndex: clamped,
    };
  };

  // UTILITIES FUNCTION
  protected checkInitialization(): asserts this is InitializedVisualizerStore {
    if (!this.database) {
      throw new Error("Database is not initialized");
    }
  }

  private buildNodeTablesWithMap(nodeTables: NodeSchema[]) {
    const builtNodeTables: NodeSchema[] = [];
    const nodeTablesMap: Map<string, NodeSchema> = new Map();

    nodeTables.forEach((t) => {
      const newTable = {
        tableName: String(t.tableName),
        tableType: t.tableType,
        primaryKey: String(t.primaryKey),
        primaryKeyType: t.primaryKeyType,
        properties: t.properties,
      };

      if (isNodeSchema(newTable)) {
        builtNodeTables.push(newTable);
        nodeTablesMap.set(t.tableName, newTable);
      }
    });

    return { nodeTables: builtNodeTables, nodeTablesMap };
  }

  private buildEdgeTablesWithMap(edgeTables: EdgeSchema[]) {
    const builtEdgeTables: EdgeSchema[] = [];
    const edgeTablesMap: Map<string, EdgeSchema> = new Map();

    edgeTables.forEach((t) => {
      const newTable = {
        tableName: String(t.tableName),
        tableType: t.tableType,
        primaryKey: String(t.primaryKey),
        primaryKeyType: t.primaryKeyType,
        properties: t.properties,
        sourceTableName: String(t.sourceTableName),
        targetTableName: String(t.targetTableName),
      };

      if (isEdgeSchema(newTable)) {
        builtEdgeTables.push(newTable);
        edgeTablesMap.set(t.tableName, newTable);
      }
    });

    return { edgeTables: builtEdgeTables, edgeTablesMap };
  }

  private publishIgraphGraph(snapshot: GraphSnapshotState) {
    const nodeCount = snapshot.nodes?.length ?? 0;
    const edgeCount = snapshot.edges?.length ?? 0;
    if (shouldDeferIgraphSync(nodeCount, edgeCount)) {
      this.controller.holdIgraphGraphSync(snapshot);
      return;
    }
    this.controller.notifyIgraphGraphChanged(snapshot);
  }

  private buildNodesWithMap(nodes: GraphNode[]): {
    nodes: GraphNode[];
    nodesMap: Map<string, GraphNode>;
  } {
    const builtNodes: GraphNode[] = [];
    const nodesMap: Map<string, GraphNode> = new Map();

    nodes.forEach((n) => {
      const builtNode = {
        id: String(n.id),
        _primaryKey: String(n._primaryKey),
        _primaryKeyValue: n._primaryKeyValue,
        tableName: String(n.tableName),
        ...(n.attributes ? { attributes: n.attributes } : {}),
      };
      builtNodes.push(builtNode);
      nodesMap.set(n.id, builtNode);
    });

    return { nodes: builtNodes, nodesMap };
  }

  private buildEdges(edges: GraphEdge[]): GraphEdge[] {
    return edges.map((e) => ({
      source: String(e.source),
      target: String(e.target),
      tableName: String(e.tableName),
      ...(e.attributes ? { attributes: e.attributes } : {}),
    }));
  }

  private buildDatabases(databases: (string | null)[]) {
    const names = databases.filter((name): name is string => !!name);
    return [...new Set(names)].sort((a, b) => a.localeCompare(b));
  }

  private buildGraphFromSnapshotState(snapshot: GraphSnapshotState) {
    return perfTime(
      "store.build",
      () => this.buildGraphFromSnapshotStateUntimed(snapshot),
      { nodes: snapshot.nodes.length, edges: snapshot.edges.length }
    );
  }

  private buildGraphFromSnapshotStateUntimed(snapshot: GraphSnapshotState) {
    const { nodes, nodesMap } = this.buildNodesWithMap(snapshot.nodes);
    const edges = this.buildEdges(snapshot.edges);
    const { nodeTables, nodeTablesMap } = this.buildNodeTablesWithMap(
      snapshot.nodeTables
    );
    const { edgeTables, edgeTablesMap } = this.buildEdgeTablesWithMap(
      snapshot.edgeTables
    );

    return {
      nodes,
      nodesMap,
      edges,
      nodeTables,
      nodeTablesMap,
      edgeTables,
      edgeTablesMap,
      directed: snapshot.directed ?? true,
    };
  }
}
