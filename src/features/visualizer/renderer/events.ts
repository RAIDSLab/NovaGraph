export const ALGORITHM_RUN_STATE_EVENT = "novagraph:algorithm-run-state";
export const ALGORITHM_RENDER_DONE_EVENT = "novagraph:algorithm-render-done";
export const FOCUS_NODE_EVENT = "novagraph:focus-node";
export const HOVER_NODE_EVENT = "novagraph:hover-node";

export type AlgorithmRunStateDetail = {
  running: boolean;
  runId?: string;
};

export type AlgorithmRenderDoneDetail = {
  runId: string;
};

/** Focus a graph node by its display label (`pk (tableName)`). */
export type FocusNodeDetail = {
  label: string;
};

export function dispatchFocusNode(label: string) {
  if (!label) return;
  window.dispatchEvent(
    new CustomEvent<FocusNodeDetail>(FOCUS_NODE_EVENT, {
      detail: { label },
    })
  );
}

/** A node hovered in the results (`label`), or the hover ended (`null`). */
export type HoverNodeDetail = {
  label: string | null;
};

export function dispatchHoverNode(label: string | null) {
  window.dispatchEvent(
    new CustomEvent<HoverNodeDetail>(HOVER_NODE_EVENT, {
      detail: { label: label || null },
    })
  );
}
