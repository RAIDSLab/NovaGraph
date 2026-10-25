export type GraphRefresh = "full" | "none" | "schema";

export function readGraphRefresh(value: unknown): GraphRefresh {
  return value === "none" || value === "schema" ? value : "full";
}
