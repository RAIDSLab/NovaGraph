export type NodeLike = {
  id: string;
  tableName: string;
  _primaryKeyValue: unknown;
};

export type NodeResolution =
  | { status: "unique"; node: NodeLike }
  | { status: "ambiguous"; count: number }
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
 * so node data never has to be part of a prompt. An exact name wins; a name
 * that only matches as a substring counts when it matches exactly one node.
 * Anything ambiguous is left for the user to pick.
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

  const matches = exact.length > 0 ? exact : partial;
  if (matches.length === 1) return { status: "unique", node: matches[0] };
  if (matches.length === 0) return { status: "none" };
  return { status: "ambiguous", count: matches.length };
}
