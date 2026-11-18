/** Characters shown on each side of a parser error position. */
const AROUND = 40;

/**
 * Kuzu's errors repeat the whole query and point at the problem with an
 * offset and a row of carets, which a small model reading a long line cannot
 * line up. Keep the error type and message, drop the echoed query, and quote
 * only the text around the reported position with the spot marked.
 *
 * `checked` is the text Kuzu parsed: the draft with "EXPLAIN " in front,
 * after the undirected rewrite, as echoed in the error when it is there.
 */
export function condenseKuzuError(error: string, checked: string): string {
  const firstLine = error.split("\n")[0].trim();
  const echoed =
    /"((?:EXPLAIN|MATCH|OPTIONAL|UNWIND|WITH|RETURN)\b[\s\S]*)"\s*\^*\s*$/i.exec(
      error
    )?.[1];
  const text = echoed ?? checked;
  const offset = /offset:\s*(\d+)/.exec(error);

  if (/^Parser exception/i.test(firstLine) && offset) {
    const at = Math.min(Number(offset[1]), text.length);
    const start = Math.max(0, at - AROUND);
    const end = Math.min(text.length, at + AROUND / 2);
    const snippet = `${start > 0 ? "…" : ""}${text.slice(start, at)}⟦HERE⟧${text.slice(at, end)}${end < text.length ? "…" : ""}`;
    return `Parser exception: the query cannot be parsed at the position marked ⟦HERE⟧: ${snippet}`;
  }

  // Binder and runtime errors are short and name the problem; only drop an
  // echoed query if one follows the message, and add the usual cause when
  // the message points somewhere else.
  const message = firstLine
    .replace(/\s*"(?:EXPLAIN\s+)?MATCH\b[\s\S]*$/i, "")
    .trim();
  return [message, likelyCause(message, text)].filter(Boolean).join(" ");
}

/** What usually causes a binder error whose wording does not say. */
function likelyCause(message: string, query: string): string | null {
  if (
    /Variable \w+ is not in scope/i.test(message) &&
    /RETURN\s+DISTINCT[\s\S]*ORDER\s+BY/i.test(query)
  ) {
    return "Likely cause: after RETURN DISTINCT, ORDER BY can only use the returned column names (ORDER BY name, not ORDER BY n.key).";
  }
  if (
    /Variable \w+ is not in scope/i.test(message) &&
    /\bUNION\b/i.test(query)
  ) {
    return "Likely cause: each part of a UNION is a separate query; a variable from one part does not exist in the other.";
  }
  if (/Function LENGTH did not receive correct arguments/i.test(message)) {
    return "Likely cause: length() needs a path variable (MATCH p = …), and that name must not also be used for a node.";
  }
  if (/Variable (\w+) is not in scope/i.test(message)) {
    return "Likely cause: the variable is used after a WITH or RETURN that did not pass it on, or before it is defined.";
  }
  return null;
}
