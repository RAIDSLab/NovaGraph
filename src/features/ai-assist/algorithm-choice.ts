import { namedBuiltins } from "./routing-check";
import type { AlgorithmLike } from "./tools/algorithm-tools";

/**
 * What the app itself can say about why a built-in algorithm was chosen,
 * computed from the question and the algorithm definitions, never asked of
 * the model: whether the user named it, which of its example questions is
 * closest to the question, what the graph lacks for it, and which other
 * built-ins come closest to the question by their examples. The model's
 * "why this algorithm" is written from these facts and may only compare
 * against the candidates listed here.
 */

export const MAX_CANDIDATES = 3;

/**
 * Added to an algorithm's similarity when it is in the same sidebar group
 * as the chosen one (centrality, community detection, paths…): those are
 * the alternatives a user would weigh, even when their example questions
 * share no word with the question.
 */
const SAME_FAMILY = 0.3;

export type CandidateFact = {
  id: string;
  title: string;
  /** Its example question closest to the user's, if any shares a word. */
  example: string | null;
  /** What the graph lacks for it: "a directed graph", "edge weights". */
  unmet: string[];
};

export type ChoiceFacts = {
  /** The user named the chosen algorithm in the question. */
  named: boolean;
  /** The chosen algorithm's example question closest to the user's. */
  example: string | null;
  /** What the graph lacks for the chosen algorithm. */
  unmet: string[];
  /** Other built-ins closest to the question, most similar first. */
  candidates: CandidateFact[];
};

const STOP = new Set(
  `a an and are as at be by can do does for from has have how i in is it its me my of on or the their them there these this to was what when where which who whom why will with all any each most more than that into find show list give tell get graph network node nodes vertex edge edges run use compute`.split(
    " "
  )
);

/** Content words, lightly stemmed so "routes" meets "route". */
export function contentWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const out = new Set<string>();
  for (const word of words) {
    if (STOP.has(word) || word.length < 2) continue;
    out.add(
      word.length > 4
        ? word.replace(/ies$/, "y").replace(/(ing|ed|es|s)$/, "")
        : word
    );
  }
  return out;
}

/** Shared words over the geometric mean of the sizes (0 to 1). */
function similarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared++;
  return shared / Math.sqrt(a.size * b.size);
}

/** The algorithm's closest example question and how close it is. */
function closest(
  words: Set<string>,
  algorithm: AlgorithmLike
): { example: string | null; score: number } {
  let best: { example: string | null; score: number } = {
    example: null,
    score: 0,
  };
  for (const example of algorithm.ai?.questions ?? []) {
    const score = similarity(words, contentWords(example));
    if (score > best.score) best = { example, score };
  }
  // The title and description count for less than an example question.
  const described = similarity(
    words,
    contentWords(`${algorithm.title} ${algorithm.description}`)
  );
  return { example: best.example, score: Math.max(best.score, described / 2) };
}

export function unmetNeeds(
  algorithm: AlgorithmLike,
  graph: { directed: boolean; weighted: boolean }
): string[] {
  const needs = algorithm.ai?.requires;
  return [
    needs?.directed && !graph.directed ? "a directed graph" : null,
    needs?.weighted && !graph.weighted ? "edge weights" : null,
  ].filter((need): need is string => need !== null);
}

export function choiceFacts(
  question: string,
  chosen: AlgorithmLike,
  algorithms: readonly AlgorithmLike[],
  graph: { directed: boolean; weighted: boolean },
  /** The sidebar group of an algorithm, by id. */
  familyOf: (id: string) => string | null = () => null
): ChoiceFacts {
  const words = contentWords(question);
  const family = familyOf(chosen.id);
  const candidates = algorithms
    .filter((a) => a.id !== chosen.id)
    .map((algorithm) => {
      const match = closest(words, algorithm);
      const kin = family !== null && familyOf(algorithm.id) === family;
      return {
        algorithm,
        example: match.example,
        score: match.score + (kin ? SAME_FAMILY : 0),
      };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CANDIDATES)
    .map(({ algorithm, example }) => ({
      id: algorithm.id,
      title: algorithm.title,
      example,
      unmet: unmetNeeds(algorithm, graph),
    }));
  return {
    named: namedBuiltins(question, [chosen]).length > 0,
    example: closest(words, chosen).example,
    unmet: unmetNeeds(chosen, graph),
    candidates,
  };
}

/** The facts as the model reads them in <choice_facts>. */
export function describeChoiceFacts(
  facts: ChoiceFacts,
  chosenTitle: string
): string {
  const lines = [
    facts.named
      ? `The user named ${chosenTitle} in the question.`
      : `The user did not name ${chosenTitle}.`,
    facts.example
      ? `Closest example question of ${chosenTitle}: "${facts.example}".`
      : `None of ${chosenTitle}'s example questions shares a word with the question; go by its description in <algorithms>.`,
    facts.unmet.length
      ? `${chosenTitle} needs ${facts.unmet.join(" and ")}, which this graph lacks.`
      : null,
    facts.candidates.length
      ? `Other built-ins closest to the question (compare with these only):\n${facts.candidates
          .map(
            (c) =>
              `- ${c.title}${c.example ? `, example: "${c.example}"` : ""}${c.unmet.length ? `; needs ${c.unmet.join(" and ")}, which this graph lacks` : ""}`
          )
          .join("\n")}`
      : "No other built-in is close to the question.",
  ];
  return lines.filter(Boolean).join("\n");
}
