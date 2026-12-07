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

/* Direction is stated in the <workspace> section, not here. */

/** Primary-key values per node table, e.g. `{ dolphins_nodes: ["Grin", "Jet"] }`. */
export type SampleKeys = Record<string, readonly string[]>;

/** Names Cypher accepts bare; anything else needs backticks. */
export const cypherName = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
    ? name
    : `\`${name.replace(/`/g, "``")}\``;

export const quote = (value: string) =>
  `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

export const isNumericType = (type: string | undefined) =>
  !!type && /INT|SERIAL|FLOAT|DOUBLE|DECIMAL/i.test(type);

/**
 * Whether algorithms see edge weights: igraph reads a property named
 * `weight` (any case) from each edge, so it must exist and be numeric.
 */
export function hasEdgeWeights(graph: {
  edgeTables: readonly SchemaEdgeTable[];
}): boolean {
  return graph.edgeTables.some((table) =>
    Object.entries(table.properties).some(
      ([name, type]) =>
        name.toLowerCase() === "weight" && isNumericType(String(type))
    )
  );
}

/** A literal for a key value of this table: the sample if allowed, else a placeholder. */
export function keyLiteral(
  table: SchemaTable,
  sample: string | undefined,
  fallback: string
) {
  if (isNumericType(table.primaryKeyType)) {
    return sample !== undefined && !isNaN(Number(sample)) ? sample : "1";
  }
  return quote(sample ?? fallback);
}

/**
 * One stored value per text property, e.g. `{ Airline: { icao: "QFA" } }`.
 * Shows which column holds what ("IATA code" is the key 'QF', not icao
 * 'QFA'). Stored data: passed only when the user shares results.
 */
export type SampleValues = Record<string, Record<string, string>>;

const MAX_SAMPLE_LENGTH = 40;

/** The first non-empty text value of each node property, per table. */
export function sampleValuesOf(
  nodes: readonly {
    tableName: string;
    attributes?: Record<string, unknown>;
  }[]
): SampleValues {
  const out: SampleValues = {};
  for (const node of nodes) {
    const table = (out[node.tableName] ??= {});
    for (const [name, value] of Object.entries(node.attributes ?? {})) {
      if (name in table || typeof value !== "string") continue;
      const text = value.trim();
      if (text && text.length <= MAX_SAMPLE_LENGTH) table[name] = text;
    }
  }
  return out;
}

const columns = (
  table: SchemaTable,
  withKey: boolean,
  samples?: Record<string, string>
) => {
  const cols = Object.entries(table.properties)
    .filter(([name]) => name !== table.primaryKey)
    .map(([name, type]) => {
      const sample = samples?.[name];
      return sample === undefined
        ? `${name} ${String(type)}`
        : `${name} ${String(type)} (e.g. ${quote(sample)})`;
    });
  if (withKey) {
    cols.unshift(
      `${table.primaryKey} ${table.primaryKeyType ?? "STRING"} PRIMARY KEY`
    );
  }
  return cols;
};

/**
 * The graph's schema as text for a prompt: table names, property names and
 * types, which tables each relationship connects, and how a node is named.
 * Stored values appear only through `sampleKeys`, which the caller passes
 * when the user shares results; without it nothing stored reaches a model.
 */
export function describeGraphSchema(
  graph: GraphSchemaSource,
  sampleKeys?: SampleKeys,
  sampleValues?: SampleValues
): string {
  const lines = [
    "Node tables:",
    ...graph.nodeTables.map(
      (table) =>
        `- ${table.tableName}(${columns(table, true, sampleValues?.[table.tableName]).join(", ")})`
    ),
    "",
    "Relationship tables:",
    ...graph.edgeTables.map((table) => {
      const props = columns(table, false);
      const tail = props.length ? `, ${props.join(", ")}` : "";
      return `- ${table.tableName}(FROM ${table.sourceTableName} TO ${table.targetTableName}${tail})`;
    }),
  ];
  if (graph.nodeTables.length === 0) lines.splice(1, 0, "- (none)");
  if (graph.edgeTables.length === 0) lines.push("- (none)");

  if (graph.nodeTables.length > 0) {
    lines.push(
      "",
      "How nodes are named: the name the app shows for a node, and the name used in results and by the user, is the value of its table's primary key. Match a node by that property, never by a property the table does not have:"
    );
    for (const table of graph.nodeTables) {
      const samples = sampleKeys?.[table.tableName] ?? [];
      const example = `(n:${cypherName(table.tableName)} {${cypherName(table.primaryKey)}: ${keyLiteral(table, samples[0], "…")}})`;
      lines.push(
        `- ${table.tableName}: key ${table.primaryKey}, match with ${example}${
          samples.length
            ? `; example keys: ${samples.map(quote).join(", ")}`
            : ""
        }`
      );
    }
  }
  return lines.join("\n");
}

/**
 * Worked Kuzu queries written against this graph's own tables, so the model
 * copies the right table and key names instead of a generic example's.
 * Every statement here must plan in Kuzu; the evaluation checks that.
 */
export function buildQueryExamples(
  graph: GraphSchemaSource,
  sampleKeys?: SampleKeys
): string | null {
  const nodeTables = new Map(graph.nodeTables.map((t) => [t.tableName, t]));
  // Prefer a relationship between nodes of one table: neighbours, paths and
  // common neighbours all make sense there.
  const rel =
    graph.edgeTables.find(
      (t) =>
        t.sourceTableName === t.targetTableName &&
        nodeTables.has(t.sourceTableName)
    ) ??
    graph.edgeTables.find(
      (t) =>
        nodeTables.has(t.sourceTableName) && nodeTables.has(t.targetTableName)
    );
  if (!rel) return null;

  const from = nodeTables.get(rel.sourceTableName)!;
  const to = nodeTables.get(rel.targetTableName)!;
  const T = cypherName(from.tableName);
  const U = cypherName(to.tableName);
  const P = cypherName(from.primaryKey);
  const Q = cypherName(to.primaryKey);
  const R = cypherName(rel.tableName);
  const samples = sampleKeys?.[from.tableName] ?? [];
  const a = keyLiteral(from, samples[0], "A");
  const b = keyLiteral(from, samples[1], "B");
  const arrow = graph.directed ? "->" : "-";
  const same = from.tableName === to.tableName;

  const examples: [string, string][] = [
    [
      "Direct neighbours of one node",
      `MATCH (a:${T} {${P}: ${a}})-[:${R}]-(n:${U}) RETURN DISTINCT n.${Q} AS neighbour`,
    ],
    [
      // Named nodes, not every node: a full degree ranking of the graph is
      // Degree Centrality (rules v25).
      "Number of distinct neighbours of a few named nodes",
      `MATCH (a:${T})-[:${R}]-(n:${U}) WHERE a.${P} IN [${a}, ${b}] RETURN a.${P} AS node, count(DISTINCT n) AS neighbours ORDER BY neighbours DESC`,
    ],
  ];
  if (graph.edgeTables.length > 1) {
    // No table in the relationship: one pattern covers every table, where
    // small models otherwise list the tables in a UNION (rules v27).
    examples.push([
      "Edges of every relationship table at once (no table in the relationship)",
      `MATCH (a:${T} {${P}: ${a}})-[r]-(n) RETURN count(r) AS edges, count(DISTINCT n) AS neighbours`,
    ]);
  }
  if (graph.directed) {
    examples.push([
      "Outgoing neighbours only (the graph is directed)",
      `MATCH (a:${T} {${P}: ${a}})-[:${R}]->(n:${U}) RETURN n.${Q} AS target`,
    ]);
  }
  if (same) {
    examples.push(
      [
        "Nodes within two hops (bounded variable-length path)",
        `MATCH (a:${T} {${P}: ${a}})-[:${R}*1..2]-(n:${T}) WHERE n.${P} <> a.${P} RETURN DISTINCT n.${P} AS node`,
      ],
      [
        "Common neighbours of two nodes",
        `MATCH (a:${T} {${P}: ${a}})-[:${R}]-(n:${T})-[:${R}]-(b:${T} {${P}: ${b}}) RETURN DISTINCT n.${P} AS common`,
      ],
      [
        "Shortest path by number of hops",
        `MATCH p = (a:${T} {${P}: ${a}})-[:${R}* SHORTEST 1..10]${arrow}(b:${T} {${P}: ${b}}) RETURN properties(nodes(p), '${from.primaryKey}') AS route, length(p) AS hops`,
      ]
    );
  }
  return examples.map(([title, query]) => `${title}:\n${query}`).join("\n\n");
}

/** Up to `per` primary-key values per node table, from the loaded graph. */
export function sampleKeysOf(
  nodes: readonly { tableName: string; _primaryKeyValue: unknown }[],
  per = 3
): SampleKeys {
  const out: Record<string, string[]> = {};
  for (const node of nodes) {
    const list = (out[node.tableName] ??= []);
    if (list.length < per) list.push(String(node._primaryKeyValue));
  }
  return out;
}
