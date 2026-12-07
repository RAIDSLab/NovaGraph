import type { EdgeSchema, NodeSchema } from "../types";

export type ExampleQuery = { label: string; query: string };

const quote = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)
    ? name
    : `\`${name.replace(/`/g, "``")}\``;

/**
 * Starter queries for an empty editor, written for this graph's own tables.
 * The last one shows the `_score` annotation column.
 */
export function exampleQueries(
  nodeTables: readonly NodeSchema[],
  edgeTables: readonly EdgeSchema[]
): ExampleQuery[] {
  const edge = edgeTables[0];
  const nodeName = edge?.sourceTableName ?? nodeTables[0]?.tableName;
  if (!nodeName) return [];
  const node = quote(nodeName);

  const examples: ExampleQuery[] = [
    {
      label: `Show ${nodeName} nodes`,
      query: `MATCH (a:${node})\nRETURN a\nLIMIT 25`,
    },
  ];
  if (edge) {
    const rel = quote(edge.tableName);
    const target = quote(edge.targetTableName);
    examples.push(
      {
        label: `Show ${edge.tableName} edges`,
        query: `MATCH (a:${node})-[r:${rel}]-(b:${target})\nRETURN a, r, b\nLIMIT 50`,
      },
      {
        label: "Shade by number of edges",
        query: `MATCH (a:${node})-[r]-()\nRETURN a, count(r) AS _score\nORDER BY _score DESC\nLIMIT 20`,
      }
    );
  }
  return examples;
}
