import type {
  GraphEdge,
  GraphNode,
  GraphSnapshotState,
} from "~/features/visualizer/types";

type QueryRow = Record<string, unknown>;

type QueryResultLike = {
  successQueries?: { objects?: QueryRow[] }[];
};

/** The node or relationship a result row carries, as a column or as the row itself. */
function rowEntity(row: QueryRow): QueryRow | null {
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

export function returnedEntity(result: QueryResultLike): QueryRow | null {
  const row = result.successQueries?.[0]?.objects?.[0];
  return row ? rowEntity(row) : null;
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

/**
 * Every relationship the result returned, one per row across all of its
 * statements, with the endpoints it is stored with (`_src` → `_dst`).
 */
export function graphEdgesFromResult(result: QueryResultLike): GraphEdge[] {
  const edges: GraphEdge[] = [];
  for (const query of result.successQueries ?? []) {
    for (const row of query.objects ?? []) {
      const entity = rowEntity(row);
      const source = entity && kuzuId(entity._src);
      const target = entity && kuzuId(entity._dst);
      if (!entity || !source || !target) continue;

      const attributes: Record<string, unknown> = {};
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
      const edge: GraphEdge = {
        source,
        target,
        tableName: typeof entity._label === "string" ? entity._label : "",
      };
      if (Object.keys(attributes).length > 0) {
        edge.attributes = attributes as GraphEdge["attributes"];
      }
      edges.push(edge);
    }
  }
  return edges;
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

/**
 * Make the cache hold exactly `next` as the `tableName` edges between two
 * nodes: those from `a` to `b` and, on an undirected graph, from `b` to `a`.
 * Edge writes read or return every such edge, so after a create, update or
 * delete the cache matches what the database stores between the pair, also
 * when it held parallel edges or none. `next` takes the place of the first
 * edge it replaces, so list order stays stable.
 */
export function replaceEdgesBetween(
  cache: GraphSnapshotState,
  pair: { a: string; b: string; tableName: string; directed: boolean },
  next: GraphEdge[]
): GraphSnapshotState {
  const { a, b, tableName, directed } = pair;
  const between = (edge: GraphEdge) =>
    edge.tableName === tableName &&
    ((edge.source === a && edge.target === b) ||
      (!directed && edge.source === b && edge.target === a));

  const edges: GraphEdge[] = [];
  let placed = false;
  for (const edge of cache.edges) {
    if (!between(edge)) {
      edges.push(edge);
    } else if (!placed) {
      edges.push(...next);
      placed = true;
    }
  }
  if (!placed) edges.push(...next);
  return { ...cache, edges };
}
