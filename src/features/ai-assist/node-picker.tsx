import { useMemo, useState } from "react";

import { Input } from "~/components/form/input";
import type { GraphNode } from "~/features/visualizer/types";

const MAX_SUGGESTIONS = 8;

/**
 * Lets the user answer "which node?" by searching the loaded graph instead
 * of typing a name from memory. The match runs locally; picking a node adds
 * its name to the composer.
 */
export function NodePicker({
  nodes,
  onPick,
}: {
  nodes: readonly GraphNode[];
  onPick: (name: string) => void;
}) {
  const [query, setQuery] = useState("");

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const found: GraphNode[] = [];
    for (const node of nodes) {
      if (String(node._primaryKeyValue).toLowerCase().includes(needle)) {
        found.push(node);
        if (found.length >= MAX_SUGGESTIONS) break;
      }
    }
    return found;
  }, [nodes, query]);

  return (
    <div className="space-y-1">
      <Input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search nodes…"
        aria-label="Search nodes"
        className="h-8 text-xs"
      />
      {matches.length > 0 && (
        <ul className="max-h-40 overflow-y-auto rounded-md border border-border">
          {matches.map((node) => (
            <li key={node.id}>
              <button
                type="button"
                className="w-full truncate px-2 py-1 text-left text-xs hover:bg-neutral-low"
                onClick={() => {
                  onPick(String(node._primaryKeyValue));
                  setQuery("");
                }}
              >
                {String(node._primaryKeyValue)}{" "}
                <span className="text-typography-tertiary">
                  ({node.tableName})
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
