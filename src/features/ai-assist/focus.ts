import type { NodeLike } from "./resolve-node";

/**
 * A node the conversation is about. `source` records where the name came
 * from: the user's own words and the actions the model proposed ("user"), or
 * an explanation of a result ("result"). Result-sourced names are graph data
 * the user may not have shared, so they are dropped when sharing is off.
 */
export type FocusEntry = {
  name: string;
  table: string;
  source: "user" | "result";
};

export const MAX_FOCUS = 8;

/** Beyond this many nodes, free text is not scanned for names. */
export const MAX_SCANNED_NODES = 100_000;

type Label = {
  lower: string;
  /** Short names match only as written: "US" is a node, "us" is a word. */
  exact: string | null;
  node: NodeLike;
  asciiStart: boolean;
  asciiEnd: boolean;
};

/** Names this short must match with the same letter case. */
const SHORT_NAME = 3;

/**
 * Everyday English words that are also plausible node names (country and
 * airport codes, word graphs). In free text they are almost always the
 * word: they count only when written exactly as a node name that has
 * capitals ("US"), and never for an all-lowercase name ("the").
 */
const COMMON_WORDS = new Set(
  `a an and are as at be but by can do for from has have he her his how i if in is it its me my no not of on or our she so than that the their them then there these they this to up us was we what when where which who why will with you your all any each few more most other some such into over out about after again also only same just very own both too`.split(
    " "
  )
);

const labelCache = new WeakMap<readonly NodeLike[], Label[]>();

const ASCII_WORD = /[A-Za-z0-9_]/;
const isNumeric = (value: string) => /^[\d.]+$/.test(value);

/**
 * Searchable labels, longest first so "Grinder" is found before "Grin".
 * Numeric keys are left out of free-text scans: in an explanation, numbers
 * are almost always scores or counts, not node ids.
 */
function labelsOf(nodes: readonly NodeLike[]): Label[] {
  let labels = labelCache.get(nodes);
  if (labels) return labels;
  labels = [];
  for (const node of nodes) {
    const name = String(node._primaryKeyValue);
    if (name.length < 2 || isNumeric(name)) continue;
    const lower = name.toLowerCase();
    const common = COMMON_WORDS.has(lower);
    // "the" as a node name is indistinguishable from the word; "US" or "IN"
    // can still be told apart by being written in capitals.
    if (common && name === lower) continue;
    labels.push({
      lower,
      exact: common || name.length <= SHORT_NAME ? name : null,
      node,
      asciiStart: ASCII_WORD.test(name[0]),
      asciiEnd: ASCII_WORD.test(name[name.length - 1]),
    });
  }
  labels.sort((a, b) => b.lower.length - a.lower.length);
  labelCache.set(nodes, labels);
  return labels;
}

/**
 * Nodes named in a piece of text, in the order they first appear. A name
 * written with Latin letters must stand as a whole word ("Jet" does not
 * match inside "Jetty"); names next to CJK text match as they are, since
 * Chinese has no spaces between words.
 */
export function findNodeMentions(
  text: string,
  nodes: readonly NodeLike[],
  max = MAX_FOCUS
): NodeLike[] {
  if (!text.trim() || nodes.length > MAX_SCANNED_NODES) return [];
  const haystack = text.toLowerCase();
  const found: { index: number; node: NodeLike }[] = [];
  const taken: [number, number][] = [];

  for (const label of labelsOf(nodes)) {
    let from = 0;
    for (;;) {
      const index = haystack.indexOf(label.lower, from);
      if (index < 0) break;
      from = index + 1;
      const end = index + label.lower.length;
      if (label.exact !== null && text.slice(index, end) !== label.exact) {
        continue;
      }
      const before = haystack[index - 1];
      const after = haystack[end];
      if (label.asciiStart && before && ASCII_WORD.test(before)) continue;
      if (label.asciiEnd && after && ASCII_WORD.test(after)) continue;
      // A shorter name inside a longer one already found is not a mention.
      if (taken.some(([s, e]) => index < e && end > s)) continue;
      taken.push([index, end]);
      found.push({ index, node: label.node });
      break;
    }
  }

  const seen = new Set<string>();
  return found
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.node)
    .filter((node) => (seen.has(node.id) ? false : (seen.add(node.id), true)))
    .slice(0, max);
}

export const toFocus = (
  node: NodeLike,
  source: FocusEntry["source"]
): FocusEntry => ({
  name: String(node._primaryKeyValue),
  table: node.tableName,
  source,
});

/**
 * The focus after a turn: the nodes it named, or the previous focus when it
 * named none, so "and its neighbours?" still refers to the last nodes
 * discussed. User-sourced entries win over the same node from a result.
 */
export function nextFocus(
  previous: readonly FocusEntry[],
  named: readonly FocusEntry[]
): FocusEntry[] {
  if (named.length === 0) return [...previous];
  const byKey = new Map<string, FocusEntry>();
  for (const entry of named) {
    const key = `${entry.table}\u0000${entry.name}`;
    const existing = byKey.get(key);
    if (
      !existing ||
      (existing.source === "result" && entry.source === "user")
    ) {
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()].slice(0, MAX_FOCUS);
}

/** What may be sent: result-sourced entries only when results are shared. */
export const shareableFocus = (
  focus: readonly FocusEntry[],
  resultsShared: boolean
) => focus.filter((entry) => resultsShared || entry.source === "user");
