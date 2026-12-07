export type NodeLike = {
  id: string;
  tableName: string;
  _primaryKeyValue: unknown;
};

export type NodeResolution =
  | { status: "unique"; node: NodeLike }
  | { status: "ambiguous"; count: number }
  /**
   * No node has this name, but exactly one contains it ("Bob" → "Bobby").
   * Offered to the user as a suggestion, never filled in.
   */
  | { status: "suggestion"; node: NodeLike }
  | { status: "none" };

/** `Alice (Person)` → name `alice`, table `person`; plain names have no table. */
function parseName(raw: string) {
  const trimmed = raw.trim();
  const match = /^(.*\S)\s*\(([^()]+)\)$/.exec(trimmed);
  return match
    ? { name: match[1].toLowerCase(), table: match[2].trim().toLowerCase() }
    : { name: trimmed.toLowerCase(), table: null };
}

/**
 * Find the node a user meant by name. Runs locally against the loaded graph,
 * so node data never has to be part of a prompt. Only an exact name (any
 * case) counts; a name found inside exactly one node's name comes back as a
 * suggestion for the user, since guessing would put a node in the dialog
 * that the user did not name. Anything ambiguous is left for the user.
 */
export function resolveNodeByName(
  raw: string,
  nodes: readonly NodeLike[]
): NodeResolution {
  const { name, table } = parseName(raw);
  if (!name) return { status: "none" };

  const exact: NodeLike[] = [];
  const partial: NodeLike[] = [];
  for (const node of nodes) {
    if (table && node.tableName.toLowerCase() !== table) continue;
    const value = String(node._primaryKeyValue).toLowerCase();
    if (value === name) exact.push(node);
    else if (exact.length === 0 && partial.length < 2 && value.includes(name)) {
      partial.push(node);
    }
  }

  if (exact.length === 1) return { status: "unique", node: exact[0] };
  if (exact.length > 1) return { status: "ambiguous", count: exact.length };
  if (partial.length === 1) return { status: "suggestion", node: partial[0] };
  if (partial.length > 1) return { status: "ambiguous", count: partial.length };
  return { status: "none" };
}
