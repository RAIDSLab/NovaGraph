import type { ReactNode } from "react";

import type { ExecuteQueryResult } from "../types";

import type { ColorMap, SizeMap } from "~/igraph/types";

/**
 * Query result that can be used for visualization
 * Compatible with BaseGraphAlgorithmResult for rendering
 */
export interface QueryVisualizationResult {
  type: "query";
  colorMap: ColorMap;
  sizeMap?: SizeMap;
  nodeColor?: Float32Array;
  nodeSize?: Float32Array;
  mode: number;
  queryData: ExecuteQueryResult;
}

/**
 * Query output component props
 */
export interface QueryOutputProps {
  data: ExecuteQueryResult;
}

/**
 * Query output component type
 */
export type QueryOutputComponent = (props: QueryOutputProps) => ReactNode;
