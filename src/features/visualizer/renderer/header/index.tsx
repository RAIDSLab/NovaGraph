import { observer } from "mobx-react-lite";

import type { GraphNode } from "../../types";
import { useStore } from "../../hooks/use-store";

import GraphRendererSearch from "./search";

export type Accessor = { label: string; accessor: (n: GraphNode) => string };

const GraphRendererHeader = observer(
  ({ onSelectNode }: { onSelectNode: (n: GraphNode | null) => void }) => {
    const { database } = useStore();
    const { nodes } = database.graph;

    const accessors: Accessor[] = [
      {
        label: "Label",
        accessor: (n: GraphNode) => String(n._primaryKeyValue),
      },
    ];

    return (
      <div className="pointer-events-none z-10 flex justify-end items-start h-fit w-full absolute top-0 left-0 right-0">
        <div className="pointer-events-auto lg:w-5/12 flex justify-end items-center mr-4 h-18">
          {/* Search */}
          {nodes.length > 0 && (
            <GraphRendererSearch
              nodes={nodes}
              accessors={accessors}
              onSelect={(n) => onSelectNode(n)}
              className="p-4 rounded-md h-max"
            />
          )}
        </div>
      </div>
    );
  }
);

export default GraphRendererHeader;
