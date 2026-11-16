import baseCompact from "./base-compact.md?raw";
import base from "./base.md?raw";
import cypher from "./cypher.md?raw";

/**
 * Bump when the wording changes in a way that could change behaviour, and
 * re-run the evaluation sets in scripts/ai-eval.
 */
export const RULES_VERSION = 1;

export const RULES = { base, baseCompact, cypher };
