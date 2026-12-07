import { observer } from "mobx-react-lite";

import ImportDropdown from "./import/import-dropdown";
import { useStore } from "./hooks/use-store";
import CreateNode from "./renderer/header/create-node";

/** Workspace picker, node creation and graph size, in the app header. */
const HeaderWorkspace = observer(function HeaderWorkspace() {
  const { database, databases, switchDatabase, deleteDatabase } = useStore();
  const { nodes, edges, nodeTables, nodeTablesMap } = database.graph;

  return (
    <div className="flex min-w-0 items-center gap-2">
      <ImportDropdown
        database={database}
        databases={databases}
        onSelectDatabase={switchDatabase}
        onDeleteDatabase={deleteDatabase}
        className="w-56"
      />
      <CreateNode
        nodes={nodes}
        nodeTables={nodeTables}
        nodeTablesMap={nodeTablesMap}
      />
      <span className="hidden truncate pl-2 text-sm tabular-nums text-typography-tertiary lg:inline">
        {nodes.length.toLocaleString()} nodes · {edges.length.toLocaleString()}{" "}
        edges
      </span>
    </div>
  );
});

export default HeaderWorkspace;
