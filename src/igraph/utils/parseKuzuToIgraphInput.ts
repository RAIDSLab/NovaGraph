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
  directed: boolean
): KuzuToIgraphParseResult {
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
          if (!weight) weight = new Float64Array(E); // default zeros
          weight[i] = numVal;
        } else {
          nonNumericWeights.note(
            `[KuzuToIgraphParsing] Non-numeric weight at edge ${i} (${e.source} -> ${e.target}); treated as 0.`
          );
        }
      }
    }
  }

  nonNumericWeights.finish(
    (total) =>
      `[KuzuToIgraphParsing] ${total} non-numeric weights were treated as 0.`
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
      weight ??= new Float64Array(edgeCount);
      weight[i] = value;
    } else {
      nonNumericWeights.note(
        `[KuzuToIgraphParsing] Non-numeric weight at edge ${i} (${edge.source} -> ${edge.target}); treated as 0.`
      );
    }
  }
  nonNumericWeights.finish(
    (total) =>
      `[KuzuToIgraphParsing] ${total} non-numeric weights were treated as 0.`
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
