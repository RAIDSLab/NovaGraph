/**
 * Evaluation of AI assist against the demo graph.
 *
 *   npm run eval:ai
 *
 * Without a provider it only checks the evaluation set itself (every gold
 * query runs, is accepted by the guard, and compares equal to itself). To
 * score a model, set:
 *
 *   AI_EVAL_PROVIDER   anthropic | openai | ollama | custom
 *   AI_EVAL_MODEL      model id
 *   AI_EVAL_API_KEY    key (not needed for a local server)
 *   AI_EVAL_BASE_URL   endpoint, when not the provider's default
 *   AI_EVAL_COMPACT    "true" to use the short rules (as for local models)
 *
 * The run fails if routing is below 90% or Cypher below 70%.
 */
import { createRequire } from "node:module";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PROVIDERS } from "../../ai-frame/src/key-store";
import { providerFor } from "../../ai-frame/src/providers";
import type { AiProviderKind } from "../../shared/ai-protocol";

import { sameAnswer, type Row } from "./compare";
import cypherCases from "./cypher.cases.json";
import routingCases from "./routing.cases.json";

import {
  runAssist,
  type AssistContext,
  type ChatFn,
} from "~/features/ai-assist/assistant";
import { inspectCypherDraft } from "~/features/ai-assist/cypher-guard";
import type {
  SchemaEdgeTable,
  SchemaTable,
} from "~/features/ai-assist/graph-schema";
import {
  resolveNodeByName,
  type NodeLike,
} from "~/features/ai-assist/resolve-node";
import { RULES } from "~/features/ai-assist/rules";
import ALL_ALGORITHMS from "~/features/visualizer/algorithms/implementations";
import { buildDemoGraphQueries } from "~/features/visualizer/demo-graph";

const ROUTING_THRESHOLD = 0.9;
const CYPHER_THRESHOLD = 0.7;

type RoutingCase = {
  q: string;
  accept: string[];
  params?: Record<string, unknown>;
  orQuestion?: boolean;
};
type CypherCase = { q: string; gold: string; ordered?: boolean };

const ALGORITHMS = ALL_ALGORITHMS.flatMap((group) => group.algorithms);

// ---- demo graph in Kuzu (Node build of the same WASM engine) ----

const kuzu = createRequire(import.meta.url)("kuzu-wasm/nodejs");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let connection: any;
let nodes: NodeLike[] = [];
const nodeTables: SchemaTable[] = [];
const edgeTables: SchemaEdgeTable[] = [];

async function query(text: string): Promise<Row[]> {
  const result = await connection.query(text);
  try {
    return (await result.getAllObjects()) as Row[];
  } finally {
    await result.close();
  }
}

async function explain(text: string) {
  try {
    await query(`EXPLAIN ${text}`);
    return { ok: true as const };
  } catch (error) {
    return {
      ok: false as const,
      error: String((error as Error).message).split("\n")[0],
    };
  }
}

function readSchema(statement: string) {
  const node = /^CREATE NODE TABLE (\w+)\((.*), PRIMARY KEY\((\w+)\)\)$/.exec(
    statement
  );
  const columns = (text: string) =>
    Object.fromEntries(
      text
        .split(",")
        .map((part) => part.trim().split(/\s+/))
        .filter((part) => part.length === 2)
    );
  if (node) {
    const properties = columns(node[2]);
    nodeTables.push({
      tableName: node[1],
      primaryKey: node[3],
      primaryKeyType: String(properties[node[3]]),
      properties,
    });
    return;
  }
  const rel = /^CREATE REL TABLE (\w+)\(FROM (\w+) TO (\w+)(?:, (.*))?\)$/.exec(
    statement
  );
  if (rel) {
    edgeTables.push({
      tableName: rel[1],
      primaryKey: "",
      sourceTableName: rel[2],
      targetTableName: rel[3],
      properties: rel[4] ? columns(rel[4]) : {},
    });
  }
}

beforeAll(async () => {
  const database = new kuzu.Database(":memory:");
  connection = new kuzu.Connection(database);
  for (const statement of buildDemoGraphQueries()) {
    readSchema(statement);
    await query(statement);
  }
  for (const table of nodeTables) {
    const rows = await query(
      `MATCH (n:${table.tableName}) RETURN n.${table.primaryKey} AS k`
    );
    nodes = nodes.concat(
      rows.map((row) => ({
        id: `${table.tableName}:${String(row.k)}`,
        tableName: table.tableName,
        _primaryKeyValue: row.k,
      }))
    );
  }
});

afterAll(async () => {
  await connection?.close?.();
});

const context = (allowCypher: boolean): AssistContext => ({
  rules: RULES,
  algorithms: ALGORITHMS,
  graph: { directed: true, nodes, nodeTables, edgeTables },
  allowCypher,
  compact: process.env.AI_EVAL_COMPACT === "true",
});

// ---- the evaluation set must be sound before it judges anything ----

describe("evaluation set", () => {
  it("loads the demo graph", () => {
    expect(nodeTables.map((table) => table.tableName).sort()).toEqual([
      "City",
      "Company",
      "Person",
      "Skill",
    ]);
    expect(edgeTables).toHaveLength(6);
    expect(nodes.length).toBeGreaterThan(50);
  });

  it("names only algorithms that exist", () => {
    const ids = new Set(ALGORITHMS.map((algorithm) => algorithm.id));
    for (const item of routingCases as RoutingCase[]) {
      for (const id of item.accept) expect(ids, item.q).toContain(id);
    }
  });

  it("uses node names that resolve to one node", () => {
    for (const item of routingCases as RoutingCase[]) {
      for (const value of Object.values(item.params ?? {})) {
        for (const name of Array.isArray(value) ? value : [value]) {
          if (typeof name !== "string") continue;
          expect(resolveNodeByName(name, nodes).status, name).toBe("unique");
        }
      }
    }
  });

  it("has gold queries that pass the guard, plan, run and return rows", async () => {
    for (const item of cypherCases as CypherCase[]) {
      const inspected = inspectCypherDraft(item.gold);
      expect(inspected, item.q).toMatchObject({ ok: true });
      expect(await explain(item.gold), item.q).toEqual({ ok: true });
      const rows = await query(item.gold);
      expect(rows.length, item.q).toBeGreaterThan(0);
      expect(sameAnswer(rows, rows, item.ordered === true), item.q).toBe(true);
    }
  });

  it("tells different answers apart", async () => {
    const people = await query("MATCH (p:Person) RETURN count(*) AS n");
    const cities = await query("MATCH (c:City) RETURN count(*) AS n");
    expect(sameAnswer(people, cities, false)).toBe(false);
    const asc = await query("MATCH (c:City) RETURN c.name ORDER BY c.name");
    const desc = await query(
      "MATCH (c:City) RETURN c.name ORDER BY c.name DESC"
    );
    expect(sameAnswer(asc, desc, false)).toBe(true);
    expect(sameAnswer(asc, desc, true)).toBe(false);
    const wide = await query(
      "MATCH (c:City) RETURN c.population, c.name ORDER BY c.name"
    );
    expect(sameAnswer(wide, asc, true)).toBe(true);
  });
});

// ---- scoring a real model ----

const providerKind = process.env.AI_EVAL_PROVIDER as AiProviderKind | undefined;
const model = process.env.AI_EVAL_MODEL ?? "";
const enabled = !!providerKind && providerKind in PROVIDERS && !!model;

const chat: ChatFn = (request) =>
  providerFor(providerKind!).chat({
    baseUrl: process.env.AI_EVAL_BASE_URL || PROVIDERS[providerKind!].baseUrl,
    apiKey: process.env.AI_EVAL_API_KEY ?? null,
    model,
    ...request,
  });

function report(name: string, failures: string[], total: number) {
  const passed = total - failures.length;
  // eslint-disable-next-line no-console
  console.log(
    [
      `${name}: ${passed}/${total} (${((passed / total) * 100).toFixed(1)}%) with ${providerKind} ${model}`,
      ...failures.map((failure) => `  ✗ ${failure}`),
    ].join("\n")
  );
  return passed / total;
}

function expectedValue(key: string, value: unknown, algorithmId: string) {
  const input = ALGORITHMS.find((a) => a.id === algorithmId)?.inputs.find(
    (candidate) => candidate.key === key
  );
  if (input?.type !== "algorithm-select") return value;
  const resolve = (name: unknown) => {
    const found = resolveNodeByName(String(name), nodes);
    return found.status === "unique" ? found.node.id : null;
  };
  return Array.isArray(value) ? value.map(resolve) : resolve(value);
}

describe.skipIf(!enabled)("model", () => {
  it(`routes requests to the right algorithm (≥ ${ROUTING_THRESHOLD * 100}%)`, async () => {
    const failures: string[] = [];
    for (const item of routingCases as RoutingCase[]) {
      let outcome;
      try {
        outcome = await runAssist(item.q, context(false), chat, explain);
      } catch (error) {
        failures.push(`${item.q} → error: ${(error as Error).message}`);
        continue;
      }
      if (item.accept.length === 0) {
        if (outcome.kind !== "message") {
          failures.push(`${item.q} → expected no action, got ${outcome.kind}`);
        }
        continue;
      }
      if (outcome.kind === "message" && item.orQuestion) continue;
      if (outcome.kind !== "algorithm") {
        failures.push(`${item.q} → ${outcome.kind}`);
        continue;
      }
      const { algorithm, values } = outcome.proposal;
      if (!item.accept.includes(algorithm.id)) {
        failures.push(`${item.q} → ${algorithm.id}`);
        continue;
      }
      if (!item.params) continue;
      const expected = Object.fromEntries(
        Object.entries(item.params).map(([key, value]) => [
          key,
          expectedValue(key, value, algorithm.id),
        ])
      );
      // Exactly the stated parameters: nothing missing, nothing invented.
      const same =
        JSON.stringify(Object.entries(values).sort()) ===
        JSON.stringify(Object.entries(expected).sort());
      if (!same) {
        failures.push(
          `${item.q} → ${algorithm.id} ${JSON.stringify(values)}, expected ${JSON.stringify(expected)}`
        );
      }
    }
    expect(
      report("Routing", failures, routingCases.length)
    ).toBeGreaterThanOrEqual(ROUTING_THRESHOLD);
  });

  it(`drafts queries that return the right answer (≥ ${CYPHER_THRESHOLD * 100}%)`, async () => {
    const failures: string[] = [];
    for (const item of cypherCases as CypherCase[]) {
      try {
        const outcome = await runAssist(item.q, context(true), chat, explain);
        if (outcome.kind !== "cypher") {
          failures.push(`${item.q} → ${outcome.kind}`);
          continue;
        }
        if (outcome.warning) {
          failures.push(`${item.q} → ${outcome.query} (${outcome.warning})`);
          continue;
        }
        const [actual, gold] = [
          await query(outcome.query),
          await query(item.gold),
        ];
        if (!sameAnswer(actual, gold, item.ordered === true)) {
          failures.push(`${item.q} → ${outcome.query}`);
        }
      } catch (error) {
        failures.push(`${item.q} → error: ${(error as Error).message}`);
      }
    }
    expect(
      report("Cypher", failures, cypherCases.length)
    ).toBeGreaterThanOrEqual(CYPHER_THRESHOLD);
  });
});
