import type { ExecuteQueryResult } from "../types";

import { applyQueryAnnotations, extractQueryAnnotations } from "./annotations";
import type { QueryVisualizationResult } from "./types";

import { MODE, type ColorMap } from "~/igraph/types";

/** Rows of the last statement that succeeded; the highlight comes from it. */
function lastStatementRows(queryResult: ExecuteQueryResult): unknown[] {
  const successes = queryResult?.successQueries;
  if (!Array.isArray(successes) || successes.length === 0) return [];
  const objects = successes[successes.length - 1]?.objects;
  return Array.isArray(objects) ? objects : [];
}

/**
 * Converts a Kuzu query result to a visualization result format
 * that can be used with activeResponse for visualization.
 *
 * Returned nodes and edges are highlighted. `_score`, `_size`, `_group` and
 * `_label` columns refine that per node (see annotations.ts).
 *
 * @example
 * const result = await executeQuery("MATCH (n:Person)-[r:KNOWS]->(m) RETURN n, r, m");
 * const visualizationResult = convertQueryToVisualizationResult(result);
 * setActiveResponse(visualizationResult);
 */
export function convertQueryToVisualizationResult(
  queryResult: ExecuteQueryResult
): QueryVisualizationResult {
  const baseColorMap: ColorMap = queryResult.colorMap || {};
  const annotations = extractQueryAnnotations(lastStatementRows(queryResult));

  if (!annotations) {
    return {
      type: "query",
      colorMap: baseColorMap,
      mode: MODE.COLOR_SHADE_DEFAULT,
      queryData: queryResult, // Include the original query data for display
    };
  }

  const { colorMap, sizeMap, mode } = applyQueryAnnotations(
    baseColorMap,
    annotations
  );
  return {
    type: "query",
    colorMap,
    sizeMap: Object.keys(sizeMap).length > 0 ? sizeMap : undefined,
    mode,
    nodeLabels:
      Object.keys(annotations.labels).length > 0
        ? annotations.labels
        : undefined,
    scoreRange: annotations.scoreRange ?? undefined,
    groupNames:
      annotations.groupNames.length > 0 ? annotations.groupNames : undefined,
    queryData: queryResult,
  };
}
