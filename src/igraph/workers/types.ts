import type {
  EdgeSchema,
  GraphEdge,
  GraphNode,
  NodeSchema,
} from "~/features/visualizer/types";

export type IgraphWorkerAlgorithmName =
  | "bfs"
  | "dfs"
  | "stronglyConnectedComponents"
  | "weaklyConnectedComponents"
  | "verticesAreAdjacent"
  | "topologicalSort"
  | "dijkstraAToB"
  | "dijkstraAToAll"
  | "bellmanFordAToB"
  | "bellmanFordAToAll"
  | "randomWalk"
  | "yenKShortestPaths"
  | "minimumSpanningTree"
  | "graphDiameter"
  | "eulerianPath"
  | "eulerianCircuit"
  | "betweennessCentrality"
  | "closenessCentrality"
  | "degreeCentrality"
  | "eigenvectorCentrality"
  | "harmonicCentrality"
  | "strengthCentrality"
  | "pageRank"
  | "louvainCommunities"
  | "leidenCommunities"
  | "fastGreedyCommunities"
  | "labelPropagation"
  | "localClusteringCoefficient"
  | "kCore"
  | "triangles"
  | "jaccardSimilarity"
  | "missingEdgePrediction";

export type IgraphWorkerGraphSnapshot = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  nodeTables: NodeSchema[];
  edgeTables: EdgeSchema[];
};

/** Topology-only payload posted to the igraph worker (no node/edge attributes). */
export type IgraphWorkerCompactTopology = {
  nodeIds: string[];
  labels: string[];
  primaryKeyValues: string[];
  tableNames: string[];
  src: Int32Array;
  dst: Int32Array;
  weight?: Float64Array;
  /** igraph vertex → index in the Store node array. */
  cosmographIndex: Int32Array;
  directed: boolean;
  topologyVersion: string;
};

export type IgraphWorkerMessageType =
  | "init"
  | "syncGraph"
  | "runAlgorithm"
  | "dispose";

export type IgraphWorkerSyncGraphPayload = {
  directed: boolean;
  compact: IgraphWorkerCompactTopology;
};

export type IgraphWorkerRunAlgorithmPayload = {
  algorithm: IgraphWorkerAlgorithmName;
  args: unknown[];
  directed: boolean;
  forceUndirected?: boolean;
  forceDirected?: boolean;
  /** Topology version; when it matches the worker cache, compact is not required. */
  graphVersion?: string;
  /** Compact topology when version is absent or the worker has no cached graph. */
  compact?: IgraphWorkerCompactTopology;
};

export type IgraphWorkerSyncGraphResult = {
  graphVersion: string;
  directed: boolean;
};

export type IgraphWorkerMessageData = {
  init: Record<string, never>;
  syncGraph: IgraphWorkerSyncGraphPayload;
  runAlgorithm: IgraphWorkerRunAlgorithmPayload;
  dispose: Record<string, never>;
};

export type IgraphWorkerMessage<T extends IgraphWorkerMessageType> = {
  id: number;
  type: T;
  data: IgraphWorkerMessageData[T];
};

export type IgraphWorkerResponse = {
  id: number;
  type: IgraphWorkerMessageType;
  data?: unknown;
  error?: string;
};
