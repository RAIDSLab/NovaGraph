import { useEffect, useRef, useState } from "react";
import { Grid, type CellComponentProps } from "react-window";
import { toast } from "sonner";

import { createGraphAlgorithm, type GraphAlgorithmResult } from "../types";
import { ClickableNodeLabel } from "../../components/clickable-node-label";
import { FlexibleScrollPanel } from "../../components/flexible-scroll-panel";
import { WhatThisMeansSection } from "../../components/what-this-means-section";

import { validateJaccardNodes } from "./jaccard-validator";

import { createAlgorithmSelectInput } from "~/features/visualizer/inputs";
import { JACCARD_MAX_NODES } from "~/features/visualizer/result-caps";
import type { JaccardSimilarityOutputData } from "~/igraph/algorithms/Misc/IgraphJaccardSimilarity";

export const jaccardSimilarity =
  createGraphAlgorithm<JaccardSimilarityOutputData>({
    id: "jaccard",
    title: "Jaccard Similarity",
    description:
      "Measures how similar chosen nodes are by the overlap of their neighbour sets. Enter 2 to 32 nodes to compare.",
    ai: {
      questions: [
        "Compare chosen nodes by the overlap of their neighbours",
        "Which of these nodes have the most contacts in common?",
      ],
    },
    inputs: [
      createAlgorithmSelectInput({
        id: "jaccard-nodes",
        key: "nodes",
        displayName: "Nodes",
        source: "nodes",
        multiple: true,
        required: true,
        validator: (value) => {
          const result = validateJaccardNodes(value);
          if (!result.success && value.length > JACCARD_MAX_NODES) {
            toast.error(result.message ?? "Too many nodes.", {
              id: "jaccard-node-cap",
            });
          }
          return result;
        },
      }),
    ],
    wasmFunction: async (igraphController, [arg1]) => {
      return await igraphController.jaccardSimilarity(arg1);
    },
    output: (props) => <Jaccard {...props} />,
  });

function Jaccard(props: GraphAlgorithmResult<JaccardSimilarityOutputData>) {
  const { nodes, similarityMatrix, maxSimilarity } = props.data;
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <p className="font-medium text-sm text-positive">
          ✓ Jaccard Similarity completed successfully
        </p>

        {/* Statistics */}
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Source:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {maxSimilarity.node1}
            </span>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Target:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {maxSimilarity.node2}
            </span>
          </div>
          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="text-typography-secondary">Max Similarity:</span>
            <span className="min-w-0 font-medium text-typography-primary break-words">
              {maxSimilarity.similarity?.toFixed(2) ?? "—"}
            </span>
          </div>
        </div>

        {/* Similarity Matrix */}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 border-t border-t-border pt-3 isolate">
        <h3 className="shrink-0 font-semibold">Similarity Matrix</h3>
        <FlexibleScrollPanel>
          <JaccardGrid nodes={nodes} similarityMatrix={similarityMatrix} />
        </FlexibleScrollPanel>
      </div>

      <WhatThisMeansSection>
        <ul className="text-typography-secondary text-sm list-disc list-inside space-y-1">
          <li>
            Jaccard similarity measures how similar two nodes’ neighborhoods
            are:
            <span className="font-medium"> |N(u) ∩ N(v)| / |N(u) ∪ N(v)|</span>.
            (Here, <span className="font-medium">N(x)</span> is the set of
            neighbors)
          </li>
          <li>
            It’s useful for <span className="font-medium">link prediction</span>
            , <span className="font-medium">community detection</span>, and{" "}
            <span className="font-medium">recommendation</span>, indicating how
            much context two nodes share.
          </li>
          <li>
            We computed pairwise similarities for{" "}
            <span className="font-medium">{nodes.length}</span> nodes. The
            highest-scoring pair is{" "}
            <span className="font-medium">{maxSimilarity.node1}</span> ↔{" "}
            <span className="font-medium">{maxSimilarity.node2}</span> with{" "}
            <span className="font-medium">
              {maxSimilarity.similarity?.toFixed(2) ?? "—"}
            </span>
            .
          </li>
          <li>
            The matrix is <span className="font-medium">symmetric</span>; larger
            values (closer to 1.00) mean stronger neighborhood overlap. Diagonal
            cells compare a node with itself and are typically{" "}
            <span className="font-medium">1.00</span>.
          </li>
          <li>
            Interpretation: <span className="font-medium">1.00</span> ⇒
            identical neighbor sets; <span className="font-medium">0.00</span> ⇒
            no shared neighbors. Very high-degree pairs may score lower even if
            they share many neighbors (ratio effect).
          </li>
        </ul>
      </WhatThisMeansSection>
    </div>
  );
}

/** Narrowest a matrix column gets; wider screens share the width out. */
const MIN_COLUMN_WIDTH = 140;

function JaccardGrid({
  nodes,
  similarityMatrix,
}: {
  nodes: JaccardSimilarityOutputData["nodes"];
  similarityMatrix: JaccardSimilarityOutputData["similarityMatrix"];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const columns = nodes.length + 1;
  const columnWidth = Math.max(
    MIN_COLUMN_WIDTH,
    Math.floor((width - 2) / columns)
  );

  return (
    <div ref={ref} className="h-full w-full">
      {width > 0 && (
        <Grid
          cellComponent={JaccardSimilarityCellComponent}
          columnCount={columns}
          rowCount={nodes.length + 1}
          rowHeight={40}
          columnWidth={columnWidth}
          cellProps={{ nodes, similarityMatrix }}
        />
      )}
    </div>
  );
}

function JaccardSimilarityCellComponent({
  columnIndex,
  rowIndex,
  style,
  nodes,
  similarityMatrix,
}: CellComponentProps<{
  nodes: JaccardSimilarityOutputData["nodes"];
  similarityMatrix: JaccardSimilarityOutputData["similarityMatrix"];
}>) {
  // Top-left corner
  if (rowIndex === 0 && columnIndex === 0) {
    return (
      <div style={style} className="bg-neutral-low border border-border" />
    );
  }

  // Top header row
  if (rowIndex === 0) {
    return (
      <div
        key={`${columnIndex}-${rowIndex}`}
        style={style}
        className="bg-neutral-low border border-border flex items-center justify-center px-2 text-sm font-medium"
      >
        <ClickableNodeLabel
          label={nodes[columnIndex - 1]}
          title={nodes[columnIndex - 1]}
          className="truncate"
        />
      </div>
    );
  }

  // Left header col
  if (columnIndex === 0) {
    return (
      <div
        key={`${columnIndex}-${rowIndex}`}
        style={style}
        className="bg-neutral-low border border-border flex items-center justify-center px-2 text-sm font-medium"
      >
        <ClickableNodeLabel
          label={nodes[rowIndex - 1]}
          title={nodes[rowIndex - 1]}
          className="truncate"
        />
      </div>
    );
  }

  // Body cell: offset indices by -1 into the matrix
  const r = rowIndex - 1;
  const c = columnIndex - 1;
  const v = similarityMatrix[r][c];

  const isDiagonal = r === c;

  return (
    <div
      // Tinted by value, so the matrix reads as a heatmap.
      style={{
        ...style,
        backgroundColor: isDiagonal
          ? undefined
          : `rgb(95 95 250 / ${(Math.min(1, Math.max(0, v)) * 0.45).toFixed(3)})`,
      }}
      className="border border-border flex items-center justify-center text-sm tabular-nums"
      title={`${nodes[r]} ↔ ${nodes[c]} = ${v.toFixed(2)}`}
    >
      <span
        title={v.toFixed(2)}
        className={isDiagonal ? "font-semibold text-primary" : ""}
      >
        {v.toFixed(2)}
      </span>
    </div>
  );
}
