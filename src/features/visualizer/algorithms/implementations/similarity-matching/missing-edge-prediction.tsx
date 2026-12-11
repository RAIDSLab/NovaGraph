import { useDynamicRowHeight, type RowComponentProps } from "react-window";

import { ClickableNodeLabel } from "../../components/clickable-node-label";
import { VirtualizedListPanel } from "../../components/virtualized-list-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";
import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";

import type { MissingEdgePredictionOutputData } from "~/igraph/algorithms/Misc/IgraphMissingEdgePrediction";
import { createNumberInput } from "~/features/visualizer/inputs";

export const missingEdgePrediction =
  createGraphAlgorithm<MissingEdgePredictionOutputData>({
    id: "missing-edge-prediction",
    title: "Missing Edge Prediction",
    description:
      "Fits a Hierarchical Random Graph (HRG) model to the graph and predicts missing edges based on the model.",
    ai: {
      questions: [
        "Which links are likely to appear in future?",
        "Suggest new connections that the structure implies",
      ],
    },
    inputs: [
      createNumberInput({
        id: "missing-edge-prediction-sample-size",
        key: "sample_size",
        displayName: "Sample Size (Accuracy)",
        // Very small sample sizes give noisy, overconfident probabilities.
        defaultValue: 500,
        min: 1,
        step: 1,
        required: true,
      }),
      createNumberInput({
        id: "missing-edge-prediction-bins",
        key: "num_of_bins",
        displayName: "Number of Bins (Precision)",
        defaultValue: 10,
        min: 1,
        step: 1,
        required: true,
      }),
    ],
    wasmFunction: async (igraphController, [arg1, arg2]) => {
      return await igraphController.missingEdgePrediction(arg1, arg2);
    },
    output: (props) => <MissingEdgePrediction {...props} />,
  });

function MissingEdgePrediction(
  props: GraphAlgorithmResult<MissingEdgePredictionOutputData>
) {
  const { predictedEdges } = props.data;

  const rowHeight = useDynamicRowHeight({
    defaultRowHeight: 44,
  });

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <p className="font-medium text-sm text-positive">
        ✓ Missing Edge Prediction completed successfully
      </p>

      {/* Statistics */}
      <p className="text-sm text-typography-secondary">
        Missing edges:{" "}
        <b className="text-typography-primary">
          showing {props.data.shownCount ?? predictedEdges.length} of{" "}
          {props.data.totalCount ?? predictedEdges.length}
        </b>
      </p>

      {/* Predicted Edges */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 border-t border-t-border pt-3 isolate">
        <h3 className="shrink-0 font-semibold">Predicted Edges</h3>
        {predictedEdges.length > 0 ? (
          <VirtualizedListPanel
            rowComponent={MissingEdgePredictionRowComponent}
            rowCount={predictedEdges.length + 1}
            rowHeight={rowHeight}
            rowProps={{ predictedEdges }}
          />
        ) : (
          <p className="text-critical font-medium">No edges can be predicted</p>
        )}
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            This fits a{" "}
            <span className="font-medium">Hierarchical Random Graph (HRG)</span>{" "}
            model to the graph and estimates which pairs of nodes are most
            likely to have a <span className="font-medium">missing edge</span>.
          </li>
          <li>
            Each suggested edge <span className="font-medium">from → to</span>{" "}
            comes with a probability (e.g., <i>73.200%</i>) that reflects how
            well that edge would fit the learned hierarchical community
            structure.
          </li>
          <li>
            Higher probabilities indicate{" "}
            <span className="font-medium">stronger model support</span> for the
            edge existing, but they are{" "}
            <span className="font-medium">not guarantees</span>, treat them as
            ranked hypotheses to verify.
          </li>
          <li>
            The predictions are influenced by{" "}
            <span className="font-medium">community/group structure</span>{" "}
            captured by the HRG; nodes placed close together in the hierarchy
            are more likely to connect.
          </li>
          <li>
            Parameter: <span className="font-medium">Sample Size</span> controls
            accuracy by drawing more HRG samples (more stable estimates,
            slower). <span className="font-medium">Number of Bins</span>{" "}
            controls probability precision (finer bins = more granular
            probabilities).
          </li>
          <li>
            Practical use: prioritize reviewing/validating the top-scoring pairs
            (e.g., domain knowledge, data audits, experiments) and consider
            adding them as candidate edges in downstream analyses.
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}

function MissingEdgePredictionRowComponent({
  index,
  style,
  predictedEdges,
}: RowComponentProps<{
  predictedEdges: MissingEdgePredictionOutputData["predictedEdges"];
}>) {
  const rowStyle = {
    ...style,
    gridTemplateColumns: "3.5rem minmax(0, 1fr) minmax(0, 1fr) 7rem",
  };
  if (index === 0) {
    return (
      <div
        className="grid bg-tabdock text-sm font-medium text-typography-secondary"
        style={rowStyle}
      >
        <span className="px-3 py-1.5 text-right">No.</span>
        <span className="px-3 py-1.5">Source</span>
        <span className="px-3 py-1.5">Target</span>
        <span className="px-3 py-1.5 text-right">Probability</span>
      </div>
    );
  }

  const predictedEdge = predictedEdges[index - 1];
  return (
    <div className="grid text-base not-odd:bg-neutral-low/50" style={rowStyle}>
      <span className="px-3 py-1.5 text-right tabular-nums text-typography-secondary">
        {index}
      </span>
      <ClickableNodeLabel
        label={predictedEdge.from}
        className="px-3 py-1.5 truncate"
      />
      <ClickableNodeLabel
        label={predictedEdge.to}
        className="px-3 py-1.5 truncate"
      />
      <span className="px-3 py-1.5 text-right tabular-nums">
        {predictedEdge.probability}
      </span>
    </div>
  );
}
