export type SchemaTable = {
  tableName: string;
  primaryKey: string;
  primaryKeyType?: string;
  properties: Record<string, unknown>;
};

export type SchemaEdgeTable = SchemaTable & {
  sourceTableName: string;
  targetTableName: string;
};

export type GraphSchemaSource = {
  nodeTables: readonly SchemaTable[];
  edgeTables: readonly SchemaEdgeTable[];
  directed: boolean;
};

const columns = (table: SchemaTable, withKey: boolean) => {
  const cols = Object.entries(table.properties)
    .filter(([name]) => name !== table.primaryKey)
    .map(([name, type]) => `${name} ${String(type)}`);
  if (withKey) {
    cols.unshift(
      `${table.primaryKey} ${table.primaryKeyType ?? "STRING"} PRIMARY KEY`
    );
  }
  return cols;
};

/**
 * The graph's schema as text for a prompt: table names, property names and
 * types, and which tables each relationship connects. It deliberately takes
 * only the table definitions, never nodes or edges, so no stored value can
 * reach a model through it.
 */
export function describeGraphSchema(graph: GraphSchemaSource): string {
  const lines = [
    graph.directed
      ? "The graph is directed."
      : "The graph is undirected: write relationship patterns without an arrow, (a)-[:REL]-(b).",
    "",
    "Node tables:",
    ...graph.nodeTables.map(
      (table) => `- ${table.tableName}(${columns(table, true).join(", ")})`
    ),
    "",
    "Relationship tables:",
    ...graph.edgeTables.map((table) => {
      const props = columns(table, false);
      const tail = props.length ? `, ${props.join(", ")}` : "";
      return `- ${table.tableName}(FROM ${table.sourceTableName} TO ${table.targetTableName}${tail})`;
    }),
  ];
  if (graph.nodeTables.length === 0) lines.splice(3, 0, "- (none)");
  if (graph.edgeTables.length === 0) lines.push("- (none)");
  return lines.join("\n");
}
