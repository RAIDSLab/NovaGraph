import { useMemo } from "react";
import { observer } from "mobx-react-lite";

import CodeEditor from "../../../components/ui/code-editor";
import type { ExecuteQueryResult } from "../types";
import { useStore } from "../hooks/use-store";

import { exampleQueries } from "../queries/example-queries";

import { DrawerActions } from "./actions-slot";

import { Button } from "~/components/ui/button";
import CopyButton from "~/components/ui/code-editor/copy-button";

export default observer(function CypherTabContent({
  cypher,
  setCypher,
  runQuery,
  onSuccessQuery,
  onErrorQuery,
}: {
  cypher: string;
  setCypher: (s: string) => void;
  runQuery: (query: string) => Promise<ExecuteQueryResult>;
  onSuccessQuery: (r: ExecuteQueryResult, query: string) => void;
  onErrorQuery: (r: ExecuteQueryResult, query: string) => void;
}) {
  const { database } = useStore();
  const { nodeTables, edgeTables, nodes, edges } = database.graph;
  const graph = useMemo(
    () => ({ nodeTables, edgeTables, nodes, edges }),
    [nodeTables, edgeTables, nodes, edges]
  );

  // Memoised value
  const isReadyToSubmit = useMemo(() => !!cypher, [cypher]);
  const examples = useMemo(
    () => (cypher.trim() ? [] : exampleQueries(nodeTables, edgeTables)),
    [cypher, nodeTables, edgeTables]
  );

  // Handle query result (error and success state and colorMap)
  const handleRunQuery = async () => {
    const result = await runQuery(cypher);
    if (!result.success) {
      onErrorQuery(result, cypher);
      return;
    }
    onSuccessQuery(result, cypher);
  };

  return (
    <div className="flex h-full flex-col gap-2">
      {examples.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs">
          <span className="text-typography-tertiary">Try:</span>
          {examples.map((example) => (
            <Button
              key={example.label}
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              title={example.query}
              onClick={() => setCypher(example.query)}
            >
              {example.label}
            </Button>
          ))}
        </div>
      )}
      <CodeEditor
        code={cypher}
        setCode={setCypher}
        graph={graph}
        language="cypher"
        className="flex-1 basis-0 min-h-0"
      />
      <DrawerActions>
        <CopyButton variant="ghost" value={cypher} />
        <Button
          type="submit"
          size="sm"
          onClick={handleRunQuery}
          disabled={!isReadyToSubmit}
        >
          Run query
        </Button>
      </DrawerActions>
    </div>
  );
});
