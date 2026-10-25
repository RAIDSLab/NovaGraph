import type {
  GraphEdge,
  GraphNode,
  GraphSnapshotState,
} from "~/features/visualizer/types";

type QueryRow = Record<string, unknown>;

type QueryResultLike = {
  successQueries?: { objects?: QueryRow[] }[];
};

export function returnedEntity(result: QueryResultLike): QueryRow | null {
  const row = result.successQueries?.[0]?.objects?.[0];
  if (!row) return null;
  const nested = Object.values(row).find(
    (value) =>
      value != null &&
      typeof value === "object" &&
      "_id" in (value as Record<string, unknown>)
  );
  if (nested && typeof nested === "object") return nested as QueryRow;
  if ("_id" in row) return row;
  return null;
}

function kuzuId(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const id = value as { table?: unknown; offset?: unknown };
  if (id.table == null || id.offset == null) return null;
  return `${id.table}_${id.offset}`;
}

export function graphNodeFromResult(
  result: QueryResultLike,
  hint: { tableName: string; primaryKey: string }
): GraphNode | null {
  const entity = returnedEntity(result);
  if (!entity) return null;
  const id = kuzuId(entity._id);
  if (!id) return null;

  const attributes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entity)) {
    if (key === "_id" || key === "_label" || key === hint.primaryKey) continue;
    attributes[key] = value;
  }

  const node: GraphNode = {
    id,
    _primaryKey: hint.primaryKey,
    _primaryKeyValue: (entity[hint.primaryKey] ??
      "") as GraphNode["_primaryKeyValue"],
    tableName:
      typeof entity._label === "string" ? entity._label : hint.tableName,
  };
  if (Object.keys(attributes).length > 0) {
    node.attributes = attributes as GraphNode["attributes"];
  }
  return node;
}

export function graphEdgeFromResult(
  result: QueryResultLike,
  hint: { source: string; target: string; tableName: string }
): GraphEdge {
  const entity = returnedEntity(result);
  const attributes: Record<string, unknown> = {};
  if (entity) {
    for (const [key, value] of Object.entries(entity)) {
      if (
        key === "_id" ||
        key === "_label" ||
        key === "_src" ||
        key === "_dst"
      ) {
        continue;
      }
      attributes[key] = value;
    }
  }

  const edge: GraphEdge = {
    source: (entity && kuzuId(entity._src)) || hint.source,
    target: (entity && kuzuId(entity._dst)) || hint.target,
    tableName:
      entity && typeof entity._label === "string"
        ? entity._label
        : hint.tableName,
  };
  if (Object.keys(attributes).length > 0) {
    edge.attributes = attributes as GraphEdge["attributes"];
  }
  return edge;
}

export function patchCreatedNode(
  cache: GraphSnapshotState,
  node: GraphNode
): GraphSnapshotState {
  return { ...cache, nodes: [...cache.nodes, node] };
}

export function patchUpdatedNode(
  cache: GraphSnapshotState,
  nodeId: string,
  next: GraphNode | null
): GraphSnapshotState {
  if (!next) return cache;
  if (!cache.nodes.some((node) => node.id === nodeId)) {
    return { ...cache, nodes: [...cache.nodes, next] };
  }
  return {
    ...cache,
    nodes: cache.nodes.map((node) => (node.id === nodeId ? next : node)),
  };
}

export function patchDeletedNode(
  cache: GraphSnapshotState,
  nodeId: string
): GraphSnapshotState {
  return {
    ...cache,
    nodes: cache.nodes.filter((node) => node.id !== nodeId),
    edges: cache.edges.filter(
      (edge) => edge.source !== nodeId && edge.target !== nodeId
    ),
  };
}

export function patchCreatedEdge(
  cache: GraphSnapshotState,
  edge: GraphEdge
): GraphSnapshotState {
  return { ...cache, edges: [...cache.edges, edge] };
}

export function patchDeletedEdge(
  cache: GraphSnapshotState,
  source: string,
  target: string,
  tableName: string
): GraphSnapshotState {
  let removed = false;
  return {
    ...cache,
    edges: cache.edges.filter((edge) => {
      if (
        removed ||
        edge.source !== source ||
        edge.target !== target ||
        edge.tableName !== tableName
      ) {
        return true;
      }
      removed = true;
      return false;
    }),
  };
}

export function patchUpdatedEdge(
  cache: GraphSnapshotState,
  source: string,
  target: string,
  tableName: string,
  next: GraphEdge | null
): GraphSnapshotState {
  if (!next) return cache;
  if (
    !cache.edges.some(
      (edge) =>
        edge.source === source &&
        edge.target === target &&
        edge.tableName === tableName
    )
  ) {
    return { ...cache, edges: [...cache.edges, next] };
  }
  let replaced = false;
  return {
    ...cache,
    edges: cache.edges.map((edge) => {
      if (
        replaced ||
        edge.source !== source ||
        edge.target !== target ||
        edge.tableName !== tableName
      ) {
        return edge;
      }
      replaced = true;
      return next;
    }),
  };
}
