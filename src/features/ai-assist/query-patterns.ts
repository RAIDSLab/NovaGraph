/**
 * Which kind of query a question asks for, decided locally from its words,
 * so the model gets the one or two worked examples closest to it instead of
 * every example. Small models copy the nearest example; the right one up
 * front means fewer drafts built on the wrong shape. Nothing here limits
 * what the model may write.
 *
 * English only for now.
 */
import {
  cypherName,
  isNumericType,
  keyLiteral,
  type GraphSchemaSource,
  type SampleKeys,
  type SchemaEdgeTable,
  type SchemaTable,
} from "./graph-schema";

export type QueryPattern =
  | "exact-hops"
  | "within-hops"
  | "weighted-path"
  | "path"
  | "common-neighbours"
  | "chain"
  | "neighbours"
  | "group-count"
  | "top"
  | "filter"
  | "count";

/** Most specific first: when more match, the first ones are kept. */
export const PATTERN_ORDER: readonly QueryPattern[] = [
  "exact-hops",
  "within-hops",
  "weighted-path",
  "path",
  "common-neighbours",
  "chain",
  "neighbours",
  "group-count",
  "top",
  "filter",
  "count",
];

/** Patterns a question gets examples for. */
export const MAX_PATTERNS = 2;

const NUMBER = "(?:\\d+|one|two|three|four|five)";

const RULES: Record<Exclude<QueryPattern, "chain">, RegExp> = {
  "exact-hops": new RegExp(
    `\\bexactly ${NUMBER} (?:\\w+ )?(?:hops?|steps?)\\b|\\b${NUMBER} (?:\\w+ )?(?:hops?|steps?) (?:away|from)\\b|\\bfriends? of (?:\\w+'s |their |his |her )?friends?\\b|\\blayer ${NUMBER}\\b`,
    "i"
  ),
  "within-hops": new RegExp(
    `\\bwithin ${NUMBER} (?:\\w+ )?(?:hops?|steps?)\\b|\\bup to ${NUMBER} (?:hops?|steps?)\\b|\\breachable\\b|\\bcan (?:\\w+ )?reach\\b`,
    "i"
  ),
  "weighted-path":
    /\b(?:lowest|smallest|minimum|least|cheapest) (?:total )?(?:\w+ )?(?:weight|cost|distance)\b|\bweighted (?:shortest )?path\b|\bcheapest (?:route|path)\b/i,
  // Not a bare "route": in a graph of routes it names the relationship.
  path: /\bshortest\b|\b(?:route|way) (?:from|between)\b|\bpaths?\b|\bfewest hops\b|\bhops? between\b|\bhow far\b/i,
  "common-neighbours":
    /\bin common\b|\bcommon (?:neighbou?rs?|friends?|contacts?)\b|\bmutual\b|\bboth (?:know|connected)\b/i,
  neighbours:
    /\bneighbou?rs?\b|\bdirectly connected\b|\bconnected (?:directly )?to\b|\badjacent\b|\blinked to\b|\bknows? directly\b|\bdirect (?:contacts?|links?)\b/i,
  "group-count":
    /\b(?:each|per)\b|\bby (?:role|type|category|country|industry|group)\b|\b(?:average|avg|mean|total|sum)\b|\bmore than \d+ \w+\?|\bat least \d+\b/i,
  top: /\b(?:oldest|youngest|largest|smallest|biggest|highest|lowest|earliest|latest|newest|most|fewest)\b|(?<!\bat )\bleast\b|\btop \d+\b/i,
  filter:
    /\b(?:older|younger|greater|less|more|fewer|bigger|smaller|higher|lower|earlier|later) than\b|\b(?:starts?|ends?) with\b|\bcontains?\b|\bafter \d{4}\b|\bbefore \d{4}\b|\b\d+ (?:to|and) \d+\b|\bbetween \d+\b|\boutside\b|\bnot in\b|\bin the \w+ (?:industry|category|country|role)\b/i,
  count: /\bhow many\b|\bcount\b|\bnumber of\b/i,
};

const STOP = new Set(["has", "have", "is", "in", "at", "of", "to", "on", "by"]);

/** The word a relationship table is mentioned by: WORKS_AT → "work", HAS_SKILL → "skill". */
export function relationshipStem(tableName: string): string | null {
  const words = tableName
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word && !STOP.has(word));
  const word = words[0];
  if (!word || word.length < 3) return null;
  return word
    .replace(/ies$/, "y")
    .replace(/(s|x|z|ch|sh)es$/, "$1")
    .replace(/([^s])s$/, "$1");
}

/** Relationship tables the question names, by stem ("work", "located", "skill"). */
export function mentionedRelationships(
  question: string,
  edgeTables: readonly SchemaEdgeTable[]
): string[] {
  return edgeTables
    .filter((table) => {
      const stem = relationshipStem(table.tableName);
      return !!stem && new RegExp(`\\b${stem}\\w*`, "i").test(question);
    })
    .map((table) => table.tableName);
}

/**
 * Up to `MAX_PATTERNS` patterns, most specific first. A path question that
 * names weights is a weighted path only; a k-hop question is not also a
 * plain path.
 */
export function detectPatterns(
  question: string,
  edgeTables: readonly SchemaEdgeTable[] = []
): QueryPattern[] {
  // Output instructions, not part of the question: "return each name once".
  question = question.replace(
    /\b(?:return )?each (?:\w+ ){0,2}once\b|\bonce each\b/gi,
    " "
  );
  const found = new Set<QueryPattern>();
  for (const pattern of PATTERN_ORDER) {
    if (pattern === "chain") {
      if (mentionedRelationships(question, edgeTables).length >= 2) {
        found.add("chain");
      }
    } else if (RULES[pattern].test(question)) {
      found.add(pattern);
    }
  }
  if (found.has("weighted-path")) {
    // "Lowest total weight" is the path's cost, not an aggregate or a ranking.
    found.delete("path");
    found.delete("group-count");
    found.delete("top");
  }
  if (found.has("exact-hops") || found.has("within-hops")) {
    found.delete("path");
    found.delete("neighbours");
  }
  // "Most connections" ranks by a count: the count example says it better.
  if (found.has("group-count")) found.delete("count");
  // A plain lookup through one relationship ("who works at X") is a
  // neighbour query by another name.
  if (
    found.size === 0 &&
    mentionedRelationships(question, edgeTables).length === 1
  ) {
    found.add("neighbours");
  }
  return PATTERN_ORDER.filter((p) => found.has(p)).slice(0, MAX_PATTERNS);
}

export type QueryExample = {
  pattern: QueryPattern;
  title: string;
  query: string;
};

const firstProperty = (
  table: SchemaTable,
  wanted: (type: string) => boolean
): string | null =>
  Object.entries(table.properties).find(
    ([name, type]) => name !== table.primaryKey && wanted(String(type))
  )?.[0] ?? null;

const isText = (type: string) => /STRING/i.test(type);

/**
 * Worked queries for every pattern this graph supports, written against its
 * own tables. Each one must plan in Kuzu; the evaluation runs all of them.
 */
export function buildPatternExamples(
  graph: GraphSchemaSource,
  sampleKeys?: SampleKeys
): QueryExample[] {
  const nodeTables = new Map(graph.nodeTables.map((t) => [t.tableName, t]));
  const usable = graph.edgeTables.filter(
    (t) =>
      nodeTables.has(t.sourceTableName) && nodeTables.has(t.targetTableName)
  );
  const rel =
    usable.find((t) => t.sourceTableName === t.targetTableName) ?? usable[0];
  if (!rel) return [];

  const arrow = graph.directed ? "->" : "-";
  const from = nodeTables.get(rel.sourceTableName)!;
  const to = nodeTables.get(rel.targetTableName)!;
  const same = from.tableName === to.tableName;
  const T = cypherName(from.tableName);
  const U = cypherName(to.tableName);
  const P = cypherName(from.primaryKey);
  const Q = cypherName(to.primaryKey);
  const R = cypherName(rel.tableName);
  const samples = sampleKeys?.[from.tableName] ?? [];
  const a = keyLiteral(from, samples[0], "A");
  const b = keyLiteral(from, samples[1], "B");

  const out: QueryExample[] = [];
  const add = (pattern: QueryPattern, title: string, query: string) =>
    out.push({ pattern, title, query });

  add(
    "neighbours",
    "Direct neighbours of one node, in either direction",
    `MATCH (a:${T} {${P}: ${a}})-[:${R}]-(n:${U}) RETURN DISTINCT n.${Q} AS neighbour`
  );
  add(
    "count",
    "How many neighbours one node has",
    `MATCH (a:${T} {${P}: ${a}})-[:${R}]-(n:${U}) RETURN count(DISTINCT n) AS neighbours`
  );
  add(
    "count",
    "How many nodes a table has",
    `MATCH (n:${T}) RETURN count(*) AS total`
  );
  add(
    "top",
    // One node, distinct neighbours: narrower than Degree Centrality's full
    // ranking of all edges, which is the algorithm's job (rules v25). One
    // row for "the node with the most", ties broken by the returned alias.
    `The node with the most distinct neighbours through ${rel.tableName}, ties broken by ${from.primaryKey}`,
    `MATCH (a:${T})-[:${R}]-(n:${U}) RETURN a.${P} AS node, count(DISTINCT n) AS neighbours ORDER BY neighbours DESC, node LIMIT 1`
  );

  const num = firstProperty(from, (type) => isNumericType(type));
  const text = firstProperty(from, isText);
  if (num) {
    const N = cypherName(num);
    add(
      "top",
      `The node with the highest ${num}`,
      `MATCH (n:${T}) RETURN n.${P} AS node ORDER BY n.${N} DESC LIMIT 1`
    );
    add(
      "filter",
      `Nodes with ${num} in a range (there is no BETWEEN)`,
      `MATCH (n:${T}) WHERE n.${N} >= 1 AND n.${N} <= 100 RETURN n.${P} AS node`
    );
    add(
      "group-count",
      `Average ${num} over all nodes`,
      `MATCH (n:${T}) RETURN avg(n.${N}) AS average`
    );
  }
  if (text) {
    const S = cypherName(text);
    add(
      "filter",
      `Nodes whose ${text} starts with a letter`,
      `MATCH (n:${T}) WHERE n.${S} STARTS WITH 'A' RETURN n.${P} AS node`
    );
    add(
      "group-count",
      `Nodes per ${text}, largest group first`,
      `MATCH (n:${T}) RETURN n.${S} AS ${S}, count(*) AS nodes ORDER BY nodes DESC`
    );
    add(
      "group-count",
      `Only the ${text} values with more than one node (filter an aggregate through WITH)`,
      `MATCH (n:${T}) WITH n.${S} AS ${S}, count(*) AS nodes WHERE nodes > 1 RETURN ${S}, nodes`
    );
  }
  const relNum = firstProperty(rel, (type) => isNumericType(type));
  if (relNum) {
    const W = cypherName(relNum);
    add(
      "filter",
      `Relationships filtered on their ${relNum} (name the relationship variable)`,
      `MATCH (a:${T})-[r:${R}]${arrow}(b:${U}) WHERE r.${W} > 1 RETURN count(r) AS relationships`
    );
  }

  if (same) {
    add(
      "exact-hops",
      "Nodes exactly two hops from one node (shortest distance 2; *1..2 would also return closer ones)",
      `MATCH p = (a:${T} {${P}: ${a}})-[:${R}* SHORTEST 1..10]-(n:${T}) WHERE length(p) = 2 RETURN n.${P} AS node`
    );
    add(
      "exact-hops",
      "Then build on them with a second MATCH: their direct neighbours",
      `MATCH p = (a:${T} {${P}: ${a}})-[:${R}* SHORTEST 1..10]-(l2:${T}) WHERE length(p) = 2 MATCH (l2)-[:${R}]-(n:${T}) RETURN DISTINCT n.${P} AS neighbour`
    );
    add(
      "within-hops",
      "Nodes within two hops (bounded variable-length path)",
      `MATCH (a:${T} {${P}: ${a}})-[:${R}*1..2]-(n:${T}) WHERE n.${P} <> a.${P} RETURN DISTINCT n.${P} AS node`
    );
    add(
      "common-neighbours",
      "Common neighbours of two nodes",
      `MATCH (a:${T} {${P}: ${a}})-[:${R}]-(n:${T})-[:${R}]-(b:${T} {${P}: ${b}}) RETURN DISTINCT n.${P} AS common`
    );
    add(
      "path",
      "Shortest path by number of hops, ignoring direction",
      `MATCH p = (a:${T} {${P}: ${a}})-[:${R}* SHORTEST 1..10]-(b:${T} {${P}: ${b}}) RETURN properties(nodes(p), '${from.primaryKey}') AS route, length(p) AS hops`
    );
    if (relNum) {
      add(
        "weighted-path",
        `Lowest total ${relNum} between two nodes, ignoring direction (name the relationship variable, read cost)`,
        `MATCH p = (a:${T} {${P}: ${a}})-[e:${R}* WSHORTEST(${relNum}) 1..10]-(b:${T} {${P}: ${b}}) RETURN properties(nodes(p), '${from.primaryKey}') AS route, cost(e) AS total`
      );
    }
  }

  // Two relationship tables end to end: X -R1-> Y -R2-> Z.
  const pair = usable
    .flatMap((r1) =>
      usable
        .filter(
          (r2) =>
            r2 !== r1 &&
            r2.sourceTableName === r1.targetTableName &&
            r2.targetTableName !== r1.sourceTableName
        )
        .map((r2) => [r1, r2] as const)
    )
    .at(0);
  if (pair) {
    const [r1, r2] = pair;
    const X = nodeTables.get(r1.sourceTableName)!;
    const Z = nodeTables.get(r2.targetTableName)!;
    add(
      "chain",
      `Two relationships end to end: ${X.tableName} → ${r1.targetTableName} → ${Z.tableName}`,
      `MATCH (x:${cypherName(X.tableName)})-[:${cypherName(r1.tableName)}]${arrow}(:${cypherName(r1.targetTableName)})-[:${cypherName(r2.tableName)}]${arrow}(z:${cypherName(Z.tableName)}) RETURN z.${cypherName(Z.primaryKey)} AS end_node, count(DISTINCT x) AS start_nodes ORDER BY start_nodes DESC`
    );
  }
  const next = same
    ? usable.find(
        (r) =>
          r !== rel &&
          r.sourceTableName === from.tableName &&
          r.targetTableName !== from.tableName
      )
    : undefined;
  if (next) {
    const Y = nodeTables.get(next.targetTableName)!;
    add(
      "chain",
      `Chain a second MATCH onto the first: where the neighbours of one node lead by ${next.tableName}`,
      `MATCH (a:${T} {${P}: ${a}})-[:${R}]-(n:${T}) MATCH (n)-[:${cypherName(next.tableName)}]${arrow}(y:${cypherName(Y.tableName)}) RETURN DISTINCT y.${cypherName(Y.primaryKey)} AS reached`
    );
  }
  return out;
}

/** Examples for these patterns, at most two per pattern, as prompt text. */
export function examplesFor(
  patterns: readonly QueryPattern[],
  examples: readonly QueryExample[]
): string | null {
  const picked = patterns.flatMap((pattern) =>
    examples.filter((e) => e.pattern === pattern).slice(0, 2)
  );
  if (picked.length === 0) return null;
  return picked.map((e) => `${e.title}:\n${e.query}`).join("\n\n");
}
