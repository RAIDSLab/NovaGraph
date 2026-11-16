import { describe, expect, it, vi } from "vitest";

import { buildRequest, runAssist } from "~/features/ai-assist/assistant";
import { inspectCypherDraft } from "~/features/ai-assist/cypher-guard";
import { describeGraphSchema } from "~/features/ai-assist/graph-schema";
import { resolveNodeByName } from "~/features/ai-assist/resolve-node";
import {
  algorithmToolName,
  buildAlgorithmTools,
  type AlgorithmLike,
} from "~/features/ai-assist/tools/algorithm-tools";
import { CYPHER_TOOL_NAME } from "~/features/ai-assist/tools/cypher-tool";
import { interpretAlgorithmCall } from "~/features/ai-assist/validate";
import ALL_ALGORITHMS from "~/features/visualizer/algorithms/implementations";

const ALGORITHMS = ALL_ALGORITHMS.flatMap((group) => group.algorithms);

const nodes = [
  { id: "p1", tableName: "Person", _primaryKeyValue: "Alice" },
  { id: "p2", tableName: "Person", _primaryKeyValue: "Alicia" },
  { id: "p3", tableName: "Person", _primaryKeyValue: "Bob" },
  { id: "c1", tableName: "City", _primaryKeyValue: "Sydney" },
  { id: "c2", tableName: "Company", _primaryKeyValue: "Sydney" },
  { id: "n1", tableName: "Item", _primaryKeyValue: 42 },
];

const graph = {
  directed: true,
  nodes,
  nodeTables: [
    {
      tableName: "Person",
      primaryKey: "name",
      primaryKeyType: "STRING",
      properties: { name: "STRING", age: "INT64" },
    },
  ],
  edgeTables: [
    {
      tableName: "KNOWS",
      primaryKey: "",
      properties: { weight: "DOUBLE" },
      sourceTableName: "Person",
      targetTableName: "Person",
    },
  ],
};

const rules = { base: "BASE", baseCompact: "COMPACT", cypher: "CYPHER" };

describe("algorithm ids and tools", () => {
  it("gives every algorithm a unique kebab-case id", () => {
    const ids = ALGORITHMS.map((algorithm) => algorithm.id);
    expect(ids.length).toBeGreaterThan(30);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("generates one valid, uniquely named tool per algorithm", () => {
    const tools = buildAlgorithmTools(ALGORITHMS);
    expect(tools).toHaveLength(ALGORITHMS.length);
    const names = tools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(tool.description.length).toBeGreaterThan(10);
      expect(tool.inputSchema.type).toBe("object");
    }
  });

  it("describes parameters from the input definitions", () => {
    const tools = buildAlgorithmTools(ALGORITHMS);
    const pageRank = tools.find((tool) => tool.name === "run_page_rank")!;
    expect(pageRank.inputSchema.properties!.damping_factor).toMatchObject({
      type: "number",
      minimum: 0,
      maximum: 1,
    });
    const dijkstra = tools.find((tool) => tool.name === "run_dijkstra_a_b")!;
    expect(Object.keys(dijkstra.inputSchema.properties!)).toEqual([
      "start_node",
      "end_node",
    ]);
    const jaccard = tools.find((tool) => tool.name === "run_jaccard")!;
    expect(jaccard.inputSchema.properties!.nodes.type).toBe("array");
  });
});

describe("resolveNodeByName", () => {
  it("prefers an exact name over a longer one that contains it", () => {
    expect(resolveNodeByName("alice", nodes)).toMatchObject({
      status: "unique",
      node: { id: "p1" },
    });
  });

  it("accepts a partial name only when it matches one node", () => {
    expect(resolveNodeByName("Bo", nodes)).toMatchObject({
      status: "unique",
      node: { id: "p3" },
    });
    expect(resolveNodeByName("Ali", nodes).status).toBe("ambiguous");
  });

  it("uses a table hint to separate nodes that share a name", () => {
    expect(resolveNodeByName("Sydney", nodes).status).toBe("ambiguous");
    expect(resolveNodeByName("Sydney (City)", nodes)).toMatchObject({
      status: "unique",
      node: { id: "c1" },
    });
  });

  it("matches non-string keys and reports unknown names", () => {
    expect(resolveNodeByName("42", nodes)).toMatchObject({
      node: { id: "n1" },
    });
    expect(resolveNodeByName("Nobody", nodes).status).toBe("none");
    expect(resolveNodeByName("  ", nodes).status).toBe("none");
  });
});

describe("interpretAlgorithmCall", () => {
  it("rejects algorithms that do not exist", () => {
    const result = interpretAlgorithmCall(
      { name: "run_made_up", input: {} },
      ALGORITHMS,
      nodes
    );
    expect(result.ok).toBe(false);
  });

  it("resolves node names to ids and keeps valid numbers", () => {
    const result = interpretAlgorithmCall(
      {
        name: "run_yen",
        input: { start_node: "Alice", end_node: "bob", k_path: 5 },
      },
      ALGORITHMS,
      nodes
    );
    expect(result).toMatchObject({
      ok: true,
      proposal: {
        algorithm: { id: "yen" },
        values: { start_node: "p1", end_node: "p3", k_path: 5 },
        notes: [],
      },
    });
  });

  it("drops out-of-range, mistyped and unknown values and says so", () => {
    const result = interpretAlgorithmCall(
      {
        name: "run_page_rank",
        input: { damping_factor: 1.5, made_up: true },
      },
      ALGORITHMS,
      nodes
    );
    if (!result.ok) throw new Error("expected a proposal");
    expect(result.proposal.values).toEqual({});
    expect(result.proposal.notes).toHaveLength(2);
  });

  it("leaves unknown and ambiguous nodes for the user", () => {
    const result = interpretAlgorithmCall(
      {
        name: "run_dijkstra_a_b",
        input: { start_node: "Ali", end_node: "Nobody" },
      },
      ALGORITHMS,
      nodes
    );
    if (!result.ok) throw new Error("expected a proposal");
    expect(result.proposal.values).toEqual({});
    expect(result.proposal.notes.join(" ")).toMatch(/Several nodes/);
    expect(result.proposal.notes.join(" ")).toMatch(/No node named "Nobody"/);
  });

  it("resolves lists of nodes and tolerates a missing input object", () => {
    const list = interpretAlgorithmCall(
      { name: "run_jaccard", input: { nodes: ["Alice", "Bob", "Alice", "X"] } },
      ALGORITHMS,
      nodes
    );
    if (!list.ok) throw new Error("expected a proposal");
    expect(list.proposal.values.nodes).toEqual(["p1", "p3"]);
    expect(list.proposal.notes).toHaveLength(1);

    const empty = interpretAlgorithmCall(
      { name: "run_page_rank", input: null },
      ALGORITHMS,
      nodes
    );
    expect(empty).toMatchObject({ ok: true, proposal: { values: {} } });
  });
});

describe("inspectCypherDraft", () => {
  const ok = (query: string) => expect(inspectCypherDraft(query).ok).toBe(true);
  const blocked = (query: string) =>
    expect(inspectCypherDraft(query).ok).toBe(false);

  it("accepts single read statements", () => {
    ok("MATCH (p:Person) RETURN p.name LIMIT 5");
    ok("  match (p:Person) where p.age > 3 return count(*);  ");
    ok("OPTIONAL MATCH (p:Person) RETURN p");
    ok("UNWIND [1,2] AS x RETURN x");
    ok("```cypher\nMATCH (n) RETURN n\n```");
  });

  it("blocks every kind of write", () => {
    blocked("CREATE (:Person {name: 'x'})");
    blocked("MATCH (p:Person) SET p.age = 1 RETURN p");
    blocked("MATCH (p:Person) DETACH DELETE p");
    blocked("MATCH (p:Person) delete p");
    blocked("MERGE (p:Person {name: 'x'}) RETURN p");
    blocked("DROP TABLE Person");
    blocked("COPY Person FROM 'x.csv'");
    blocked("CALL threads=1");
    blocked("MATCH (p:Person) REMOVE p.age");
  });

  it("blocks a second statement hidden after a read", () => {
    blocked("MATCH (p) RETURN p; DROP TABLE Person");
    blocked("MATCH (p) RETURN p;\n// note\nCREATE (:Person {name:'x'})");
  });

  it("does not mistake strings, comments or property names for clauses", () => {
    ok("MATCH (p:Person) WHERE p.name = 'CREATE; DROP' RETURN p");
    ok("MATCH (p:Person) /* delete */ RETURN p // set");
    ok("MATCH (p:Person) RETURN p.set, p.`delete`");
    ok('MATCH (p:Person) WHERE p.name = "a;b" RETURN p');
  });

  it("rejects empty drafts and non-read statements", () => {
    blocked("");
    blocked("   ;  ");
    blocked("EXPLAIN MATCH (p) RETURN p");
    blocked("SELECT * FROM Person");
  });

  it("returns the statement without fence or trailing semicolon", () => {
    expect(inspectCypherDraft("```\nMATCH (n) RETURN n;\n```")).toEqual({
      ok: true,
      query: "MATCH (n) RETURN n",
    });
  });
});

describe("what is sent to the model", () => {
  const secretGraph = {
    ...graph,
    nodes: [
      { id: "s1", tableName: "Person", _primaryKeyValue: "TopSecretName" },
    ],
  };
  const context = {
    rules,
    algorithms: ALGORITHMS as AlgorithmLike[],
    graph: secretGraph,
    allowCypher: true,
    compact: false,
  };

  it("describes tables and properties but never stored values", () => {
    const text = describeGraphSchema(graph);
    expect(text).toContain("Person(name STRING PRIMARY KEY, age INT64)");
    expect(text).toContain("KNOWS(FROM Person TO Person, weight DOUBLE)");
    expect(text).toContain("directed");
    expect(describeGraphSchema({ ...graph, directed: false })).toContain(
      "undirected"
    );
  });

  it("includes the schema and query tool only when queries are allowed", () => {
    const withCypher = buildRequest("q", context);
    expect(withCypher.system[0]).toBe("BASE\n\nCYPHER");
    expect(withCypher.system[1]).toContain("Person(");
    expect(withCypher.tools.at(-1)!.name).toBe(CYPHER_TOOL_NAME);

    const without = buildRequest("q", { ...context, allowCypher: false });
    expect(without.system[0]).toBe("BASE");
    expect(without.system[1]).not.toContain("Person(");
    expect(without.tools.some((tool) => tool.name === CYPHER_TOOL_NAME)).toBe(
      false
    );
    expect(
      buildRequest("q", { ...context, compact: true, allowCypher: false })
        .system[0]
    ).toBe("COMPACT");
  });

  it("contains no node or edge data", () => {
    const request = JSON.stringify(buildRequest("find hubs", context));
    expect(request).not.toContain("TopSecretName");
    expect(request).not.toContain('"s1"');
  });

  it("keeps the cacheable prefix identical across graphs", () => {
    const other = buildRequest("x", {
      ...context,
      graph: { ...secretGraph, nodeTables: [], edgeTables: [] },
    });
    const first = buildRequest("y", context);
    expect(other.system[0]).toBe(first.system[0]);
    expect(other.tools).toEqual(first.tools);
  });
});

describe("runAssist", () => {
  const context = {
    rules,
    algorithms: ALGORITHMS as AlgorithmLike[],
    graph,
    allowCypher: true,
    compact: false,
  };
  const explainOk = vi.fn(async () => ({ ok: true as const }));
  const draft = (query: string) => ({
    toolCall: { name: CYPHER_TOOL_NAME, input: { query, explanation: "why" } },
    text: "",
  });

  it("turns an algorithm call into a proposal", async () => {
    const outcome = await runAssist(
      "path from Alice to Bob",
      context,
      async () => ({
        toolCall: {
          name: algorithmToolName("dijkstra-a-b"),
          input: { start_node: "Alice", end_node: "Bob" },
        },
        text: "",
      }),
      explainOk
    );
    expect(outcome).toMatchObject({
      kind: "algorithm",
      proposal: { values: { start_node: "p1", end_node: "p3" } },
    });
  });

  it("passes a clarifying question through as a message", async () => {
    const outcome = await runAssist(
      "?",
      context,
      async () => ({ toolCall: null, text: "Which node?" }),
      explainOk
    );
    expect(outcome).toEqual({ kind: "message", text: "Which node?" });
  });

  it("returns a draft that Kuzu can plan", async () => {
    const explain = vi.fn(async () => ({ ok: true as const }));
    const outcome = await runAssist(
      "count people",
      context,
      async () => draft("MATCH (p:Person) RETURN count(*);"),
      explain
    );
    expect(explain).toHaveBeenCalledWith("MATCH (p:Person) RETURN count(*)");
    expect(outcome).toEqual({
      kind: "cypher",
      query: "MATCH (p:Person) RETURN count(*)",
      explanation: "why",
      warning: null,
    });
  });

  it("never plans or returns a write, even if the model drafts one", async () => {
    const explain = vi.fn(async () => ({ ok: true as const }));
    const outcome = await runAssist(
      "delete everyone",
      context,
      async () => draft("MATCH (p:Person) DETACH DELETE p"),
      explain
    );
    expect(outcome.kind).toBe("error");
    expect(explain).not.toHaveBeenCalled();
  });

  it("asks once for a fix when Kuzu rejects the draft", async () => {
    const chat = vi
      .fn()
      .mockResolvedValueOnce(draft("MATCH (p:Persn) RETURN p"))
      .mockResolvedValueOnce(draft("MATCH (p:Person) RETURN p"));
    const explain = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        error: "Table Persn does not exist.",
      })
      .mockResolvedValueOnce({ ok: true });
    const outcome = await runAssist("people", context, chat, explain);
    expect(chat).toHaveBeenCalledTimes(2);
    expect(chat.mock.calls[1][0].messages[0].content).toContain(
      "Table Persn does not exist."
    );
    expect(outcome).toMatchObject({
      kind: "cypher",
      query: "MATCH (p:Person) RETURN p",
      warning: null,
    });
  });

  it("hands over a failing draft with the error after one retry", async () => {
    const chat = vi.fn(async () => draft("MATCH (p:Persn) RETURN p"));
    const explain = vi.fn(async () => ({
      ok: false as const,
      error: "Table Persn does not exist.",
    }));
    const outcome = await runAssist("people", context, chat, explain);
    expect(chat).toHaveBeenCalledTimes(2);
    expect(outcome).toMatchObject({
      kind: "cypher",
      warning: expect.stringContaining("Table Persn does not exist."),
    });
  });

  it("refuses a query draft for a graph without a query editor", async () => {
    const outcome = await runAssist(
      "count",
      { ...context, allowCypher: false },
      async () => draft("MATCH (p:Person) RETURN count(*)"),
      explainOk
    );
    expect(outcome.kind).toBe("error");
  });
});
