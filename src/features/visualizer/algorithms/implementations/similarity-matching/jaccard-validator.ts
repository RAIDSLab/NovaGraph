import { JACCARD_MAX_NODES } from "~/features/visualizer/result-caps";

export function validateJaccardNodes(value: readonly unknown[]): {
  success: boolean;
  message?: string;
} {
  if (value.length > JACCARD_MAX_NODES) {
    return {
      success: false,
      message: `Select at most ${JACCARD_MAX_NODES} nodes.`,
    };
  }
  if (value.length > 1) return { success: true };
  return {
    success: false,
    message: "Enter at least 2 nodes to compare.",
  };
}
