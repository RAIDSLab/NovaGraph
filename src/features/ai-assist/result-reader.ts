/**
 * Reads parts of a full result on the model's request (`read_result`), so the
 * prompt only has to carry a small card. Everything returned here is graph
 * data leaving the browser: a reader exists only for a shared result, and
 * each answer is bounded in size.
 */

export type ReadRequest = {
  /** Which list in the result; may be left out when there is only one. */
  part?: string;
  /** 1-based positions, inclusive. Ranked lists are ordered highest first. */
  from?: number;
  to?: number;
  /** Find these nodes (by name) wherever they appear in the part. */
  nodes?: string[];
};

export type ResultReader = (request: ReadRequest) => string;

/** One answer stays under this many characters (about 1,000 tokens). */
export const MAX_READ_CHARS = 4000;
/** Entries returned by one range read. */
export const MAX_READ_ENTRIES = 50;
/** Members shown inside one entry (a layer, a community, a path). */
export const MAX_READ_MEMBERS = 100;
/** Names looked up by one read. */
export const MAX_READ_NODES = 20;

export type ReadablePart = {
  name: string;
  entries: unknown[];
  /** The numeric field the list is ranked by, highest first. */
  rankedBy: string | null;
  /** Entries are text lines (query rows): a name matches anywhere in them. */
  textLines?: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const round = (value: number) =>
  Number.isInteger(value) ? value : Number(value.toPrecision(4));

const SCORE_KEYS = [
  "centrality",
  "value",
  "probability",
  "similarity",
  "size",
] as const;

/** Per-node rendering arrays, not results to read. */
const SKIP_KEYS = new Set([
  "scores",
  "membership",
  "colorMap",
  "sizeMap",
  "nodeColor",
  "nodeSize",
]);

function rankedBy(items: unknown[]): string | null {
  const first = items.find(isRecord);
  if (!first) return null;
  for (const key of SCORE_KEYS) {
    const value = first[key];
    if (typeof value === "number") return key;
    if (typeof value === "string" && value.trim() && !isNaN(Number(value))) {
      return key;
    }
  }
  return null;
}

/**
 * The lists of an algorithm result in the order the card shows them. Typed
 * arrays are left out, so a kept reader holds only what can be read.
 */
export function readableParts(data: unknown): ReadablePart[] {
  if (!isRecord(data)) return [];
  const parts: ReadablePart[] = [];
  for (const [name, value] of Object.entries(data)) {
    if (SKIP_KEYS.has(name) || !Array.isArray(value) || value.length === 0) {
      continue;
    }
    const key = rankedBy(value);
    const entries = key
      ? [...value].sort(
          (a, b) =>
            Number((b as Record<string, unknown>)[key]) -
            Number((a as Record<string, unknown>)[key])
        )
      : [...value];
    parts.push({ name, entries, rankedBy: key });
  }
  return parts;
}

/** An entry as one line; inner lists are capped and state their size. */
export function formatEntry(
  entry: unknown,
  members = MAX_READ_MEMBERS
): string {
  const shrink = (value: unknown): unknown => {
    if (typeof value === "number") return round(value);
    if (typeof value === "bigint") return String(value);
    if (Array.isArray(value)) {
      const kept = value.slice(0, members).map(shrink);
      if (value.length > members) {
        kept.push(`… ${value.length - members} more, ${value.length} in total`);
      }
      return kept;
    }
    if (isRecord(value)) {
      return Object.fromEntries(
        Object.entries(value)
          .filter(([key]) => !SKIP_KEYS.has(key))
          .map(([key, inner]) => [key, shrink(inner)])
      );
    }
    return value;
  };
  return JSON.stringify(shrink(entry));
}

/** Where a name occurs in an entry: the entry itself, or a position inside one of its lists. */
function locate(
  entry: unknown,
  name: string,
  textLines = false
): { field: string | null; position: number; size: number } | null {
  if (textLines && typeof entry === "string") {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(
      `(^|[^\\p{L}\\p{N}_])${escaped}($|[^\\p{L}\\p{N}_])`,
      "iu"
    ).test(entry)
      ? { field: null, position: 0, size: 0 }
      : null;
  }
  const same = (value: unknown) =>
    (typeof value === "string" || typeof value === "number") &&
    String(value).toLowerCase() === name;
  if (same(entry)) return { field: null, position: 0, size: 0 };
  if (!isRecord(entry)) return null;
  for (const [field, value] of Object.entries(entry)) {
    if (same(value)) return { field: null, position: 0, size: 0 };
    if (Array.isArray(value)) {
      const index = value.findIndex(same);
      if (index >= 0) return { field, position: index + 1, size: value.length };
    }
  }
  return null;
}

const clampText = (text: string) =>
  text.length <= MAX_READ_CHARS
    ? text
    : `${text.slice(0, MAX_READ_CHARS)}\n… (answer cut at ${MAX_READ_CHARS} characters; ask for a narrower range)`;

const positive = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : null;

/** `part` names a list here, or the only list is meant. */
function choosePart(
  parts: ReadablePart[],
  requested: string | undefined
): ReadablePart | string {
  if (parts.length === 0) return "This result has no lists to read.";
  const wanted = requested?.trim().toLowerCase();
  const match = wanted
    ? parts.find((part) => part.name.toLowerCase() === wanted)
    : parts.length === 1
      ? parts[0]
      : undefined;
  if (match) return match;
  const names = parts
    .map((part) => `${part.name} (${part.entries.length})`)
    .join(", ");
  return wanted
    ? `There is no part called "${requested}". Parts: ${names}.`
    : `Say which part to read. Parts: ${names}.`;
}

/**
 * Answer one read. Node lookups report where each name occurs (its rank, or
 * which entry contains it and where); ranges return entries by position.
 */
export function readParts(parts: ReadablePart[], request: ReadRequest): string {
  const chosen = choosePart(parts, request.part);
  if (typeof chosen === "string") return chosen;
  const { name, entries, rankedBy: key, textLines } = chosen;
  const order = key ? `ranked by ${key}, highest first` : "in result order";
  const lines: string[] = [];

  const names = (request.nodes ?? [])
    .filter((n): n is string => typeof n === "string" && n.trim() !== "")
    .slice(0, MAX_READ_NODES);
  for (const raw of names) {
    const wanted = raw.trim().toLowerCase();
    const hits: string[] = [];
    entries.forEach((entry, index) => {
      const at = locate(entry, wanted, textLines);
      if (!at) return;
      hits.push(
        at.field === null
          ? `${name} #${index + 1} of ${entries.length}: ${formatEntry(entry, 10)}`
          : `${name} #${index + 1} of ${entries.length}, position ${at.position} of ${at.size} in "${at.field}"`
      );
    });
    lines.push(
      hits.length
        ? `"${raw}": ${hits.slice(0, 5).join("; ")}${hits.length > 5 ? `; and ${hits.length - 5} more places` : ""}`
        : `"${raw}": not in ${name}`
    );
  }

  const from = positive(request.from);
  const to = positive(request.to);
  if (from !== null || to !== null || names.length === 0) {
    const start = Math.min(from ?? 1, entries.length);
    const end = Math.min(
      to ?? start + MAX_READ_ENTRIES - 1,
      start + MAX_READ_ENTRIES - 1,
      entries.length
    );
    lines.push(
      `${name}: entries ${start}-${end} of ${entries.length} (${order})`,
      ...entries
        .slice(start - 1, end)
        .map((entry, i) => `#${start + i} ${formatEntry(entry)}`)
    );
  }
  return clampText(lines.join("\n"));
}

export function createAlgorithmReader(data: unknown): ResultReader | null {
  const parts = readableParts(data);
  if (parts.length === 0) return null;
  return (request) => readParts(parts, request);
}

/** Rows of a query result as one-line strings, read like any other part. */
export function createRowReader(rows: string[]): ResultReader | null {
  if (rows.length === 0) return null;
  const parts: ReadablePart[] = [
    { name: "rows", entries: rows, rankedBy: null, textLines: true },
  ];
  return (request) => readParts(parts, { ...request, part: "rows" });
}
