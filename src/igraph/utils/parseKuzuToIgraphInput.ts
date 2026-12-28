import type { KuzuToIgraphParseResult } from "../types";
import type { IgraphWorkerCompactTopology } from "../workers/types";

import { computeTopologyFingerprintFromInput } from "./graphFingerprint";
import { createWarnBatch } from "./warn-once";

import type { GraphEdge, GraphNode } from "~/features/visualizer/types";

/**
 * Convert Kuzu input into Igraph input
 */
export function parseKuzuToIgraphInput(
  nodes: GraphNode[],
  edges: GraphEdge[],
  directed: boolean,
  options: {
    /**
     * Weight of an edge without a numeric `weight` once some edge has one.
     * Defaults to 1, for igraph's own runs and generated algorithms alike.
     */
    missingWeight?: number;
  } = {}
): KuzuToIgraphParseResult {
  const missingWeight = options.missingWeight ?? 1;
  if (nodes.length > 0x80000000) {
    throw new Error(
      "Vertex ID exceeds 32-bit signed range expected by igraph 32 bit (WASM)."
    );
  }

  let KuzuToIgraph = new Map<string, number>();
  let IgraphToKuzu = new Map<number, string>();

  const E = edges.length;

  // Edge lists (32-bit signed to match typical igraph_int_t in wasm32 builds)
  const src = new Int32Array(E);
  const dst = new Int32Array(E);

  let weight: Float64Array | undefined; // allocate lazily when we see the first numeric weight
  let nextId = KuzuToIgraph.size;
  const nonNumericWeights = createWarnBatch();

  const getOrAssign = (label: string): number => {
    const existing = KuzuToIgraph.get(label);
    if (existing !== undefined) return existing;

    // Guard against exceeding 32-bit signed max (2^31 - 1)
    if (nextId >= 0x7fffffff) {
      throw new Error(
        "Vertex ID exceeds 32-bit signed range expected by igraph 32-bit (WASM)."
      );
    }

    const id = nextId++;
    KuzuToIgraph.set(label, id);
    IgraphToKuzu.set(id, label);

    return id;
  };

  for (let i = 0; i < E; i++) {
    const e = edges[i];

    const sId = getOrAssign(e.source);
    const tId = getOrAssign(e.target);
    src[i] = sId;
    dst[i] = tId;

    if (e.attributes) {
      const weightKey = Object.keys(e.attributes).find(
        (key) => key.toLowerCase() === "weight"
      );
      if (weightKey) {
        const val = e.attributes[weightKey];
        let numVal: string | number | boolean | null = null;
        if (typeof val === "number") {
          numVal = val;
        } else if (val instanceof Number) {
          numVal = val.valueOf();
        }

        if (
          typeof numVal !== "string" &&
          typeof numVal !== "boolean" &&
          numVal !== null &&
          Number.isFinite(numVal)
        ) {
          if (!weight) {
            weight = new Float64Array(E);
            if (missingWeight !== 0) weight.fill(missingWeight);
          }
          weight[i] = numVal;
        } else {
          nonNumericWeights.note(
            `[KuzuToIgraphParsing] Non-numeric weight at edge ${i} (${e.source} -> ${e.target}); treated as ${missingWeight}.`
          );
        }
      }
    }
  }

  nonNumericWeights.finish(
    (total) =>
      `[KuzuToIgraphParsing] ${total} non-numeric weights were treated as ${missingWeight}.`
  );

  // Make sure all declared nodes get an ID
  // including isolated ones
  for (const node of nodes) {
    getOrAssign(node.id);
  }

  const nodesAssigned = nextId;
  if (nodes.length < nodesAssigned) {
    throw new Error(
      `Inconsistent graph: edge list references ${nodesAssigned} unique nodes, but only ${nodes.length} declared.`
    );
  }

  // Build node map
  const nodesMap: Map<string, GraphNode> = new Map(
    nodes.map((node) => [node.id, node])
  );
  const storeIndexOf = new Map<string, number>();
  for (let i = 0; i < nodes.length; i++) storeIndexOf.set(nodes[i].id, i);

  const labels = new Array<string>(nodesAssigned);
  const cosmographIndex = new Int32Array(nodesAssigned);
  for (const [kuzuId, igraphId] of KuzuToIgraph) {
    const node = nodesMap.get(kuzuId);
    labels[igraphId] = node ? displayLabelForNode(node) : kuzuId;
    cosmographIndex[igraphId] = storeIndexOf.get(kuzuId) ?? igraphId;
  }

  return {
    IgraphInput: { nodes: nodesAssigned, src, dst, directed, weight },
    KuzuToIgraphMap: KuzuToIgraph,
    IgraphToKuzuMap: IgraphToKuzu,
    nodesMap,
    cosmographIndex,
    labels,
  };
}

/**
 * The part of the graph made of some relationship tables: their edges, and
 * every node of the node tables they connect (isolated ones included). Node
 * i is igraph vertex i of this part; `cosmographIndex` still points into the
 * full store, whose size is `storeNodeCount`. Edges without a weight count
 * 1.0 here, as generated algorithms are told.
 */
export function parseTablesToIgraphInput(
  snapshot: {
    nodes: GraphNode[];
    edges: GraphEdge[];
    edgeTables: readonly {
      tableName: string;
      sourceTableName: string;
      targetTableName: string;
    }[];
  },
  edgeTables: readonly string[],
  directed: boolean
): KuzuToIgraphParseResult {
  const chosen = new Set(edgeTables);
  const nodeTables = new Set<string>();
  for (const table of snapshot.edgeTables) {
    if (!chosen.has(table.tableName)) continue;
    nodeTables.add(table.sourceTableName);
    nodeTables.add(table.targetTableName);
  }
  const edges = snapshot.edges.filter((edge) => chosen.has(edge.tableName));
  // A table with several FROM/TO pairs may connect more tables than the
  // schema's one pair names: keep every endpoint too.
  const endpoints = new Set<string>();
  for (const edge of edges) {
    endpoints.add(edge.source);
    endpoints.add(edge.target);
  }
  const nodes = snapshot.nodes.filter(
    (node) => nodeTables.has(node.tableName) || endpoints.has(node.id)
  );
  const parsed = parseKuzuToIgraphInput(nodes, edges, directed, {
    missingWeight: 1,
  });
  const storeIndex = new Map<string, number>();
  snapshot.nodes.forEach((node, index) => {
    if (!storeIndex.has(node.id)) storeIndex.set(node.id, index);
  });
  const cosmographIndex = new Int32Array(parsed.IgraphInput.nodes);
  for (const [id, vertex] of parsed.KuzuToIgraphMap) {
    cosmographIndex[vertex] = storeIndex.get(id) ?? -1;
  }
  return {
    ...parsed,
    cosmographIndex,
    storeNodeCount: snapshot.nodes.length,
  };
}

export function displayLabelForNode(node: GraphNode): string {
  return `${String(node._primaryKeyValue)} (${node.tableName})`;
}

/**
 * Main-thread step of a worker sync. igraph vertex i is store node i, so the
 * only lookup built here is id -> index; labels and the cosmograph index fall
 * out of the node order. Use parseKuzuToIgraphInput when a full parse result
 * (with nodesMap) is needed instead.
 */
export function toCompactTopology(
  nodes: GraphNode[],
  edges: GraphEdge[],
  directed: boolean
): IgraphWorkerCompactTopology {
  const nodeCount = nodes.length;
  if (nodeCount >= 0x7fffffff) {
    throw new Error(
      "Vertex ID exceeds 32-bit signed range expected by igraph 32-bit (WASM)."
    );
  }

  const indexOf = new Map<string, number>();
  const nodeIds = new Array<string>(nodeCount);
  const labels = new Array<string>(nodeCount);
  const primaryKeyValues = new Array<string>(nodeCount);
  const tableNames = new Array<string>(nodeCount);
  const cosmographIndex = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    const node = nodes[i];
    if (!indexOf.has(node.id)) indexOf.set(node.id, i);
    nodeIds[i] = node.id;
    primaryKeyValues[i] = String(node._primaryKeyValue);
    tableNames[i] = node.tableName;
    labels[i] = displayLabelForNode(node);
    cosmographIndex[i] = i;
  }

  const edgeCount = edges.length;
  const src = new Int32Array(edgeCount);
  const dst = new Int32Array(edgeCount);
  let weight: Float64Array | undefined;
  const weightKeyByTable = new Map<string, string | null>();
  const nonNumericWeights = createWarnBatch();

  for (let i = 0; i < edgeCount; i++) {
    const edge = edges[i];
    const s = indexOf.get(edge.source);
    const t = indexOf.get(edge.target);
    if (s === undefined || t === undefined) {
      throw new Error(
        `Inconsistent graph: edge ${edge.source} -> ${edge.target} references a node that is not declared.`
      );
    }
    src[i] = s;
    dst[i] = t;

    const attributes = edge.attributes;
    if (!attributes) continue;
    let weightKey = weightKeyByTable.get(edge.tableName);
    if (weightKey === undefined || (weightKey && !(weightKey in attributes))) {
      weightKey =
        Object.keys(attributes).find((key) => key.toLowerCase() === "weight") ??
        null;
      weightKeyByTable.set(edge.tableName, weightKey);
    }
    if (!weightKey) continue;

    const raw = attributes[weightKey] as unknown;
    const value =
      typeof raw === "number"
        ? raw
        : raw instanceof Number
          ? raw.valueOf()
          : Number.NaN;
    if (Number.isFinite(value)) {
      weight ??= new Float64Array(edgeCount).fill(1);
      weight[i] = value;
    } else {
      nonNumericWeights.note(
        `[KuzuToIgraphParsing] Non-numeric weight at edge ${i} (${edge.source} -> ${edge.target}); treated as 1.`
      );
    }
  }
  nonNumericWeights.finish(
    (total) =>
      `[KuzuToIgraphParsing] ${total} non-numeric weights were treated as 1.`
  );

  return {
    nodeIds,
    labels,
    primaryKeyValues,
    tableNames,
    src,
    dst,
    weight,
    cosmographIndex,
    directed,
    topologyVersion: computeTopologyFingerprintFromInput({
      nodes: nodeCount,
      src,
      dst,
      weight,
    }),
  };
}

export function parseFromCompact(
  compact: IgraphWorkerCompactTopology,
  directed: boolean
): KuzuToIgraphParseResult {
  const n = compact.nodeIds.length;
  const KuzuToIgraph = new Map<string, number>();
  const IgraphToKuzu = new Map<number, string>();
  const nodesMap = new Map<string, GraphNode>();

  for (let i = 0; i < n; i++) {
    const id = compact.nodeIds[i];
    KuzuToIgraph.set(id, i);
    IgraphToKuzu.set(i, id);
    nodesMap.set(id, {
      id,
      _primaryKey: "",
      _primaryKeyValue: compact.primaryKeyValues[i] ?? compact.labels[i] ?? id,
      tableName: compact.tableNames[i] ?? "",
    });
  }

  const cosmographIndex =
    compact.cosmographIndex ??
    Int32Array.from({ length: n }, (_, index) => index);

  return {
    IgraphInput: {
      nodes: n,
      src: compact.src,
      dst: compact.dst,
      directed,
      weight: compact.weight,
    },
    KuzuToIgraphMap: KuzuToIgraph,
    IgraphToKuzuMap: IgraphToKuzu,
    nodesMap,
    cosmographIndex,
    labels: compact.labels,
  };
}

export function compactTransferList(
  compact: IgraphWorkerCompactTopology
): Transferable[] {
  const list: Transferable[] = [
    compact.src.buffer,
    compact.dst.buffer,
    compact.cosmographIndex.buffer,
  ];
  if (compact.weight) {
    list.push(compact.weight.buffer);
  }
  return list;
}
