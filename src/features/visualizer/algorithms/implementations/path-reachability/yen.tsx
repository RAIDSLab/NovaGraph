import { useDynamicRowHeight, type RowComponentProps } from "react-window";
import { useState } from "react";

import { PathTableHeader, PathTableRow } from "../../components/path-table";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import InputComponent, {
  createAlgorithmSelectInput,
  createEmptyInputResult,
  createNumberInput,
  createSwitchInput,
} from "~/features/visualizer/inputs";
import { yenSliceSteps } from "~/features/visualizer/layer-slice";

// Infered from src/wasm/algorithms
type YenOutputData = {
  source: string;
  target: string;
  k: number;
  weighted: boolean;
  paths: {
    num: number;
    path: string[];
    weight?: number;
  }[];
};

export const yen = createGraphAlgorithm<YenOutputData>({
  id: "yen",
  title: "Yen's K Shortest Paths",
  description: "Finds the K shortest paths from one node to another",
  ai: {
    questions: [
      "Top k alternative paths between two nodes",
      "Backup routes besides the shortest one",
    ],
  },
  inputs: [
    createAlgorithmSelectInput({
      id: "yen-start-node",
      key: "start_node",
      displayName: "Start Node",
      source: "nodes",
      required: true,
    }),
    createAlgorithmSelectInput({
      id: "yen-end-node",
      key: "end_node",
      displayName: "End Node",
      source: "nodes",
      required: true,
    }),
    createNumberInput({
      id: "yen-k-paths",
      key: "k_path",
      displayName: "K Paths",
      defaultValue: 3,
      min: 1,
      step: 1,
      required: true,
    }),
  ],
  wasmFunction: async (igraphController, [arg1, arg2, k]) => {
    return await igraphController.yenKShortestPaths(arg1, arg2, k);
  },
  output: (props) => <Yen {...props} />,
  buildSliceSteps: yenSliceSteps,
});

function Yen(props: GraphAlgorithmResult<YenOutputData>) {
  const { source, target, k, weighted, paths } = props.data;

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 44,
  });

  const showWeightsInput = createSwitchInput({
    id: "mst-show-weights",
    key: "show_weights",
    displayName: "Show Weights",
    defaultValue: weighted ?? false,
    disabled: !weighted,
    showLabel: false,
  });

  const [showWeight, setShowWeight] = useState(
    createEmptyInputResult(showWeightsInput)
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Yen's K Shortest Path completed successfully
        </p>

        {/* Statistics */}
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Source:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {source}
            </span>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Target</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {target}
            </span>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">
              Number of Paths (K):
            </span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {k}
            </span>
          </div>
        </div>

        {/* Paths */}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 border-t border-t-border pt-3 isolate">
        <div className="flex items-center justify-between">
          <h3 className="shrink-0 font-semibold">Shortest Paths</h3>
          <div className="flex gap-2">
            <span className="text-sm">Show Weight:</span>
            <InputComponent
              input={showWeightsInput}
              value={showWeight.value}
              onChange={setShowWeight}
            />
          </div>
        </div>
        {paths.length > 0 ? (
          <VirtualizedListPanel
            rowComponent={YenPathRowComponent}
            rowCount={paths.length + 1}
            rowHeight={rowHeight}
            rowProps={{ showWeight: showWeight.value ?? false, paths }}
          />
        ) : (
          <p className="text-critical font-medium">
            No shortest paths exist because target isn't reachable
          </p>
        )}
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            Yen’s algorithm lists the{" "}
            <span className="font-medium">K loopless shortest paths</span> from
            <span className="font-medium"> {source}</span> to{" "}
            <span className="font-medium">{target}</span>, ordered from lowest
            total weight to higher.
          </li>
          <li>
            “Loopless” means{" "}
            <span className="font-medium">no repeated nodes</span> within a
            single path; different paths may share segments.
          </li>
          <li>
            Yen's algorithm assumes{" "}
            <span className="font-medium">non-negative weights</span>.
          </li>
          <li>
            Each row shows the path’s <span className="font-medium">rank</span>,{" "}
            <span className="font-medium">hop count</span>,{" "}
            <span className="font-medium">total weight</span> (toggled), and the{" "}
            <span className="font-medium">node sequence</span>.
          </li>
          <li>
            <span className="font-medium">K = 1</span> matches the standard
            single shortest path (e.g., Dijkstra’s output on non-negative
            weights).
          </li>
          <li>
            Useful when you need{" "}
            <span className="font-medium">alternatives</span> for routing or
            resilience planning (e.g., if the best path is congested or
            unavailable).
          </li>
          <li>
            If weights are hidden or the graph is unweighted, paths are ranked
            by <span className="font-medium">hops</span> (each edge treated as
            cost 1).
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}

function YenPathRowComponent({
  index,
  style,
  showWeight,
  paths,
}: RowComponentProps<{
  showWeight: boolean;
  paths: YenOutputData["paths"];
}>) {
  if (index === 0) {
    return (
      <PathTableHeader style={style} first="Rank" showWeight={showWeight} />
    );
  }

  const path = paths[index - 1];
  return (
    <PathTableRow
      style={style}
      first={path.num}
      path={path.path}
      weight={path.weight}
      showWeight={showWeight}
    />
  );
}
