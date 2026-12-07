import { useDynamicRowHeight } from "react-window";

import { StepTableRow } from "../../components/step-table";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import type { EulerianPathOutputData } from "~/igraph/algorithms/Misc/IgraphEulerianPath";
import { eulerianPathSliceSteps } from "~/features/visualizer/layer-slice";

export const eulerianPath = createGraphAlgorithm<EulerianPathOutputData>({
  id: "eulerian-path",
  title: "Eulerian Path",
  description: "Finds a path that visits every edge exactly once.",
  ai: {
    questions: [
      "Can every edge be traversed exactly once without returning to the start?",
    ],
  },
  inputs: [],
  wasmFunction: async (igraphController, _) => {
    return await igraphController.eulerianPath();
  },
  output: (props) => <EulerianPath {...props} />,
  buildSliceSteps: eulerianPathSliceSteps,
});

function EulerianPath(props: GraphAlgorithmResult<EulerianPathOutputData>) {
  const { start, end, path, hasPath, message } = props.data;
  const hasUsablePath = (hasPath ?? true) && path.length > 0;

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 44,
  });

  const cumulative = path.reduce<number[]>((acc, step, i) => {
    const prev = acc[i - 1] ?? 0;
    acc.push(prev + (step.weight ?? 1));
    return acc;
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        {hasUsablePath ? (
          <p className="font-medium text-sm text-positive">
            ✓ Eulerian Path completed successfully
          </p>
        ) : (
          <p className="font-medium text-sm text-warning">
            {message ?? "No Eulerian path exists for the current graph."}
          </p>
        )}

        {/* Statistics */}
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">First Vertex:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {hasUsablePath ? start : "N/A"}
            </span>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Last Vertex:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {hasUsablePath ? end : "N/A"}
            </span>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Total Weight:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {hasUsablePath ? cumulative[path.length - 1] : 0}
            </span>
          </div>
        </div>

        {/* Step By Step */}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 border-t border-t-border pt-3 isolate">
        <h3 className="shrink-0 font-semibold">Step By Step</h3>
        <VirtualizedListPanel
          rowComponent={StepTableRow}
          rowCount={path.length + 1}
          rowHeight={rowHeight}
          rowProps={{ cumulative, path }}
        />
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            An Eulerian path is a walk that{" "}
            <span className="font-medium">uses every edge exactly once</span>{" "}
            but doesn’t need to return to the start.
          </li>
          <li>
            The path here begins at <span className="font-medium">{start}</span>{" "}
            and ends at <span className="font-medium">{end}</span>, listing
            every traversed edge in order with the{" "}
            <span className="font-medium">running total</span>.
          </li>
          <li>
            Existence implies Eulerian path conditions: all edges lie in one
            connected component, and in undirected graphs{" "}
            <span className="font-medium">
              zero or two vertices have odd degree
            </span>{" "}
            (zero means the path is also a circuit). In directed graphs, every
            vertex has in-degree = out-degree, except at most one start vertex
            (out − in = 1) and one end vertex (in − out = 1).
          </li>
          <li>
            Practical use: you can plan a{" "}
            <span className="font-medium">single sweep</span> that covers all
            links without repetitions.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}
