/**
 * A local look at the tool the model chose, for the two misroutes the rules
 * alone do not prevent:
 *
 * - `draft_algorithm` for something a built-in already computes: the spec
 *   names it ("PageRank", "breadth-first search", "Louvain").
 * - `draft_cypher` that ranks every node by its edge count (or total edge
 *   weight) in both directions: that is Degree Centrality (Node Strength).
 *   A question about one direction only stays a query.
 * - `draft_cypher` for one shortest path between two named nodes: that is
 *   Dijkstra (A to B). Built-ins come before queries (rules v30).
 * - `draft_algorithm` where a query may be the action: the question uses a
 *   property a custom algorithm cannot read, or the task is query-shaped
 *   (a bounded neighbourhood, a per-node aggregate) with no step-by-step
 *   state (rules v32).
 *
 * The result is a note sent back once; the model may keep its choice, since
 * a question can ask for a variant the built-in does not offer.
 */
import { readAlgorithmSpec } from "../custom-algorithms/draft-tool";

import {
  RUN_ALGORITHM_TOOL,
  algorithmToolName,
  type AlgorithmLike,
  type AlgorithmToolMode,
} from "./tools/algorithm-tools";

/** Built-ins named at most in one note. */
const MAX_NAMED = 3;
/** Names this short or shorter are matched as whole words only. */
const SHORT_NAME = 5;
/** Run-together names ("pagerank") are compared only from this length. */
const COMPACT_NAME = 8;

const spaced = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const compact = (text: string) => spaced(text).replace(/ /g, "");

/** "Page Rank", "page-rank", "WCC" for "Weakly Connected (WCC)". */
export function algorithmNames(algorithm: AlgorithmLike): string[] {
  const title = spaced(
    algorithm.title.replace(/\([^)]*\)/g, " ").replace(/\balgorithm\b/gi, " ")
  );
  const acronym = /\(([A-Z]{2,5})\)/.exec(algorithm.title)?.[1];
  const names = [title, spaced(algorithm.id), acronym && spaced(acronym)];
  return [...new Set(names.filter((n): n is string => !!n))];
}

function mentions(text: string, name: string): boolean {
  const words = ` ${spaced(text)} `;
  if (!name.includes(" ") && name.length <= SHORT_NAME) {
    return words.includes(` ${name} `);
  }
  if (words.includes(` ${name} `)) return true;
  const joined = name.replace(/ /g, "");
  return joined.length >= COMPACT_NAME && compact(text).includes(joined);
}

/** Built-in algorithms a piece of text names, in catalog order. */
export function namedBuiltins<T extends AlgorithmLike>(
  text: string,
  algorithms: readonly T[]
): T[] {
  return algorithms
    .filter((a) => algorithmNames(a).some((name) => mentions(text, name)))
    .slice(0, MAX_NAMED);
}

const toolFor = (algorithm: AlgorithmLike, mode?: AlgorithmToolMode) =>
  mode === "single"
    ? `${RUN_ALGORITHM_TOOL} with algorithm "${algorithm.id}"`
    : algorithmToolName(algorithm.id);

const EVERY_NODE =
  /\b(rank|ranking|all nodes|every node|each node|all vertices|every vertex|each vertex)\b/i;

const EDGE_COUNT = /\b(edges?|connections?|links?|degree)\b/i;
const WEIGHT_SUM = /\b(weights?|strength)\b/i;
/** Wording that makes the ranking narrower than the built-in measure. */
const NARROWER =
  /\b(distinct|only|in-degree|out-degree|indegree|outdegree|outgoing only|incoming only|top \d+|top (?:one|two|three|five|ten))\b/i;

const INBOUND =
  /\b(arriv\w*|incoming|inbound|in-?edges?|in-strength|receiv\w*|pointing (?:to|at|into) (?:it|them|each|every))\b/i;
const OUTBOUND =
  /\b(leav\w*|outgoing|outbound|out-?edges?|out-strength|sen[dt]s?|sending|points? (?:out|away))\b/i;
const BOTH_WAYS =
  /\b(ignoring (?:the )?directions?|either direction|both directions|regardless of direction|any direction)\b/i;

/**
 * The question asks about edges in one direction only ("the edges that
 * arrive at it", "outgoing weight"). Degree Centrality and Node Strength
 * count both, so they do not answer it: on the evaluation's routes graph
 * Node Strength gave in- plus out-weight where in-weight alone was asked.
 * Naming both directions ("incoming and outgoing equally") is not narrower.
 */
export function oneDirection(question: string): boolean {
  if (BOTH_WAYS.test(question)) return false;
  return INBOUND.test(question) !== OUTBOUND.test(question);
}

/**
 * A full ranking of every node by its edges (or edge weights) in both
 * directions, from the question alone: small models write it as several
 * UNIONed queries the query-shape check below does not recognise.
 */
export function wholeGraphRanking(
  question: string,
  relationshipTables: readonly string[] = [],
  nodeTables: readonly string[] = []
): "degree-centrality" | "node-strength" | null {
  if (
    !EVERY_NODE.test(question) ||
    NARROWER.test(question) ||
    oneDirection(question)
  )
    return null;
  const words = question.toLowerCase();
  // "Rank airports by …" in a graph of several node tables: one table only.
  if (
    nodeTables.length > 1 &&
    nodeTables.some((name) => {
      const stem = name.toLowerCase().replace(/[^a-z0-9]/g, "");
      return stem.length > 2 && new RegExp(`\\b${stem}`).test(words);
    })
  )
    return null;
  if (
    relationshipTables.some((name) =>
      new RegExp(`\\b${name.toLowerCase().replace(/[^a-z0-9_]/g, "")}\\b`).test(
        words
      )
    )
  )
    return null;
  if (WEIGHT_SUM.test(question)) return "node-strength";
  if (EDGE_COUNT.test(question)) return "degree-centrality";
  return null;
}

/**
 * The built-in measure a query computes for every node: an edge count or a
 * weight sum per node over one undirected relationship pattern, ranked, with
 * no filter and no named node. Anything narrower stays a query.
 */
export function wholeGraphMeasure(
  question: string,
  query: string
): "degree-centrality" | "node-strength" | null {
  if (!EVERY_NODE.test(question) || oneDirection(question)) return null;
  const q = query.replace(/\s+/g, " ");
  if (!/\border by\b/i.test(q)) return null;
  if (/->|<-|\bwhere\b|\blimit\b|\*|\{/i.test(q)) return null;
  // One relationship pattern only: a measure of each node's own edges.
  if ((q.match(/-\[/g) ?? []).length !== 1) return null;
  if (/\bsum\s*\(/i.test(q)) return "node-strength";
  if (/\bcount\s*\(/i.test(q)) return "degree-centrality";
  return null;
}

/**
 * One shortest path between two named nodes, which Dijkstra (A to B)
 * computes: `WSHORTEST` always, a fewest-hop `SHORTEST` only on a graph
 * without edge weights (Dijkstra follows the weights). All shortest paths,
 * a filter or a missing endpoint stay a query.
 */
export function shortestPathQuery(query: string, weighted: boolean): boolean {
  const q = query.replace(/\s+/g, " ");
  if (/\ball shortest\b/i.test(q) || /\bwhere\b/i.test(q)) return false;
  if ((q.match(/\{/g) ?? []).length !== 2) return false;
  if (/\bwshortest\b/i.test(q)) return true;
  return !weighted && /\bshortest\b/i.test(q);
}

/**
 * The question asks for code itself ("write an algorithm", "implement",
 * "give me the code for"), not only for an answer. A code in the data
 * ("airport codes", "the short code of every airport") is not.
 */
const ASKS_FOR_CODE =
  /\b(?:implement|implementation|assemblyscript|custom algorithm)\b|\b(?:write|give|return|show|generate|create)\b[^.?!]{0,40}\b(?:algorithm|(?:code|program)\b(?!\s+(?:of|for (?:each|every|all))\b))/i;

export const asksForCode = (question: string) => ASKS_FOR_CODE.test(question);

/**
 * Wording of a computation that carries state from step to step: rounds,
 * fixed points, greedy or optimal choices, randomness, removal. Such a task
 * is Create, whatever else it says; the query-shape check stays silent.
 */
const STATEFUL =
  /\b(?:rounds?|iterat\w*|repeat\w*|until|converg\w*|such that|fixed point|greed\w*|one at a time|maxim(?:um|al|ise|ize)|optimal|flows?|cliques?|colou?r\w*|matching|random\w*|probabilit\w*|expected|simulat\w*|spread\w*|remov\w*|delet\w*)\b|\bas many\b.{0,60}\bas possible\b/i;

const HOP_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};
const HOPS =
  /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten) hops?\b/gi;
const AGGREGATE =
  /\b(?:sum|add(?:s|ing)? up|total|count|number of|how many|largest|smallest|highest|lowest|average|mean)\b/i;
const LOCAL =
  /\b(?:edges?|in-?edges?|out-?edges?|neighbou?rs?|weights?|degrees?)\b/i;

/**
 * What one plain query could compute in a custom algorithm's task: nodes
 * or paths within a stated bound of at most 10 hops, or a per-node
 * aggregate of its own edges or neighbours. Null when the task carries
 * state from step to step or states more than 10 hops. A path with no
 * stated bound is not query-shaped: a query's path stops at 10 hops, so it
 * is right on any graph only when the question limits it (Create, rules v32).
 */
export function queryShaped(text: string): string | null {
  if (STATEFUL.test(text)) return null;
  const hops = [...text.matchAll(HOPS)].map((m) => {
    const word = m[1].toLowerCase();
    return HOP_WORDS[word] ?? Number(word);
  });
  if (hops.some((k) => k > 10)) return null;
  if (hops.length) return "nodes or paths within a few hops";
  if (AGGREGATE.test(text) && LOCAL.test(text)) {
    return "a per-node aggregate of edges or neighbours";
  }
  return null;
}

type TableLike = {
  tableName: string;
  primaryKey?: string;
  properties?: Record<string, unknown>;
};

/**
 * Properties a custom algorithm cannot read that the text names: every
 * node and relationship property except primary keys and the edge weight.
 * Matched as whole words, with underscores read as spaces.
 */
export function unreadableProperties(
  text: string,
  graph: {
    nodeTables: readonly TableLike[];
    edgeTables: readonly TableLike[];
  }
): string[] {
  const words = ` ${spaced(text)} `;
  const found = new Set<string>();
  const tables = [
    ...graph.nodeTables.map((t) => ({ t, edge: false })),
    ...graph.edgeTables.map((t) => ({ t, edge: true })),
  ];
  for (const { t, edge } of tables) {
    for (const name of Object.keys(t.properties ?? {})) {
      if (name === t.primaryKey) continue;
      if (edge && name.toLowerCase() === "weight") continue;
      const key = spaced(name);
      if (key.length < 3) continue;
      if (words.includes(` ${key} `)) found.add(name);
    }
  }
  return [...found];
}

export type RoutingNote = {
  /** For the process view. */
  summary: string;
  /** For the model, in the <routing_check> section. */
  text: string;
};

/**
 * A custom algorithm chosen where a query may be the action: the question
 * needs a property the algorithm cannot read, or the task is query-shaped.
 */
function queryNote(
  text: string,
  graph: { nodeTables: readonly TableLike[]; edgeTables: readonly TableLike[] },
  names: { draftAlgorithm: string; draftCypher: string }
): RoutingNote | null {
  const properties = unreadableProperties(text, graph);
  if (properties.length) {
    const list = properties.map((p) => `\`${p}\``).join(", ");
    return {
      summary: `The custom algorithm's task uses ${properties.join(", ")}, which a custom algorithm cannot read. Asked the model to check`,
      text: `The question uses ${list}, which a custom algorithm cannot read: it sees only the graph's structure and the edge weight. If one plain query computes the answer, call ${names.draftCypher}. If the property only picks the nodes the computation starts from, call propose_plan (a query finds them, then the algorithm runs). If it limits the nodes or edges the computation runs over, call reply_to_user with kind "cannot_do". Call ${names.draftAlgorithm} again only if the answer does not need the property, and say why in reason.`,
    };
  }
  const shape = queryShaped(text);
  if (!shape) return null;
  return {
    summary: `The custom algorithm's task looks like ${shape}, which one query may compute. Asked the model to check`,
    text: `The task looks like ${shape}, which one plain query may compute: bounded patterns up to 10 hops, aggregates, and SHORTEST or WSHORTEST paths. Call ${names.draftCypher} if one such query computes exactly what the question asks. Otherwise call ${names.draftAlgorithm} again and say in reason which step-by-step state the computation needs that a query cannot carry.`,
  };
}

export function routingCheck(
  toolCall: { name: string; input: unknown },
  question: string,
  context: {
    algorithms: readonly AlgorithmLike[];
    algorithmTools?: AlgorithmToolMode;
    /** Edges carry a numeric weight: Dijkstra then follows it. */
    weighted?: boolean;
    graph?: {
      edgeTables: readonly TableLike[];
      nodeTables: readonly TableLike[];
    };
  },
  names: { draftAlgorithm: string; draftCypher: string }
): RoutingNote | null {
  const mode = context.algorithmTools;
  if (toolCall.name === names.draftAlgorithm) {
    // The user asked for code: a built-in is not what was asked for.
    if (asksForCode(question)) return null;
    const spec = readAlgorithmSpec(toolCall.input);
    const found = namedBuiltins(
      `${spec.name} ${spec.task}`,
      context.algorithms
    );
    if (!found.length) {
      return context.graph && names.draftCypher
        ? queryNote(
            `${question} ${spec.name} ${spec.task}`,
            context.graph,
            names
          )
        : null;
    }
    const list = found
      .map((a) => `${a.title} (${toolFor(a, mode)})`)
      .join(", ");
    return {
      summary: `The custom algorithm's description names a built-in: ${found.map((a) => a.title).join(", ")}. Asked the model to check`,
      text: `Built-in algorithms that may already compute this: ${list}. Call one of them instead only if it computes exactly what the question asks, with every value and rule the question gives (probabilities, start nodes, stopping and tie-breaking rules); a built-in that lacks one of them does not. Otherwise call ${names.draftAlgorithm} again and say in reason what the built-in lacks.`,
    };
  }
  if (toolCall.name === names.draftCypher) {
    const input =
      typeof toolCall.input === "object" && toolCall.input !== null
        ? (toolCall.input as Record<string, unknown>)
        : {};
    const query = typeof input.query === "string" ? input.query : "";
    const dijkstra =
      shortestPathQuery(query, context.weighted === true) &&
      context.algorithms.find((a) => a.id === "dijkstra-a-b");
    if (dijkstra) {
      return {
        summary: `The query finds one shortest path between two named nodes, which ${dijkstra.title} computes. Asked the model to check`,
        text: `The draft finds one shortest path between two named nodes. The built-in ${dijkstra.title} (${toolFor(dijkstra, mode)}) computes exactly that: call it instead with the two nodes, unless the question asks for something it does not give (several paths, a hop limit, a filter); then call ${names.draftCypher} again with the same query.`,
      };
    }
    const id =
      wholeGraphMeasure(question, query) ??
      wholeGraphRanking(
        question,
        context.graph?.edgeTables.map((t) => t.tableName),
        context.graph?.nodeTables.map((t) => t.tableName)
      );
    const algorithm = id && context.algorithms.find((a) => a.id === id);
    if (!algorithm) return null;
    const what =
      id === "node-strength"
        ? "total edge weight"
        : "number of edges, counting both directions";
    return {
      summary: `The query ranks every node by its ${what}, which ${algorithm.title} computes. Asked the model to check`,
      text: `The draft ranks every node of the graph by its ${what}. The built-in ${algorithm.title} (${toolFor(algorithm, mode)}) computes exactly that. Call it instead, unless the question limits the ranking to some nodes or tables; then call ${names.draftCypher} again with the same query.`,
    };
  }
  return null;
}
