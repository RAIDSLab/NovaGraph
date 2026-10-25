/** Output tables show at most this many rows. Canvas encoding stays complete. */
export const OUTPUT_TABLE_CAP = 1000;

/** Jaccard is pairwise; more than this is rejected before WASM. */
export const JACCARD_MAX_NODES = 32;

/** Missing-edge prediction keeps the highest-probability pairs. */
export const MISSING_EDGE_TOP_N = 200;

/** Appended when the last Cypher statement has no top-level LIMIT or SKIP. */
export const CYPHER_DEFAULT_LIMIT = 1000;

/** Safety net on materialized query rows. Kuzu may still allocate during execution. */
export const CYPHER_HARD_ROW_CAP = 5000;
