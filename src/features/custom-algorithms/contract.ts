/**
 * The contract between NovaGraph and an algorithm written outside the app
 * (by a model, later): what it declares about itself, what it may ask for,
 * and the four kinds of result it can produce. Everything here is plain
 * data, checked before anything is compiled.
 */

/** Parameter types and the AssemblyScript type each one arrives as. */
export const PARAM_TYPES = {
  number: "f64",
  integer: "i32",
  boolean: "bool",
  /** A node, chosen by name in the dialog; the algorithm gets its index. */
  node: "i32",
} as const;

export type ParamType = keyof typeof PARAM_TYPES;

export type CustomParam = {
  /** Identifier used in `run(...)`: letters, digits and underscores. */
  key: string;
  label: string;
  type: ParamType;
  /** A node parameter's default may be a node index or a node name. */
  default?: number | boolean | string;
  min?: number;
  max?: number;
};

/**
 * - node-scores: one number per node (a ranking, like centrality).
 * - node-labels: one integer per node (groups, like communities); -1 = none.
 * - node-list: an ordered list of nodes (a path, a selection).
 * - value: one number for the whole graph.
 */
export const OUTPUT_KINDS = [
  "node-scores",
  "node-labels",
  "node-list",
  "value",
] as const;

export type OutputKind = (typeof OUTPUT_KINDS)[number];

export type CustomManifest = {
  name: string;
  description: string;
  output: OutputKind;
  params: CustomParam[];
  /**
   * The relationship tables the algorithm runs on: their edges and the
   * nodes of their node tables, nothing else of the database. Absent: the
   * whole graph. Set by AI assist from the question, never by the code's
   * author.
   */
  edgeTables?: string[];
};

export const MAX_PARAMS = 8;

/** Pages of 64 KiB: 16384 = 1 GiB, the most an algorithm may use. */
export const MAX_MEMORY_PAGES = 16384;
const MIN_I32 = -(2 ** 31);
const MAX_I32 = 2 ** 31 - 1;
const KEY = /^[a-z][a-z0-9_]{0,31}$/;
/** Names the scaffold or AssemblyScript already uses. */
const RESERVED = new Set([
  "run",
  "random",
  "degree",
  "neighbor",
  "weight",
  "score",
  "label",
  "f64",
  "i32",
  "bool",
  "u32",
  "i64",
  "u64",
  "f32",
  "let",
  "const",
  "function",
  "return",
]);

/**
 * Parameter keys made valid without asking the model again: "startNode" →
 * "start_node", "Damping-Factor" → "damping_factor", a reserved or repeated
 * key gets a suffix. Safe because the scaffold calls run(...) by position, so
 * the names in the code do not have to match. Small models (qwen3.5 4B,
 * 2026-11-23) resent the same invalid key through every repair round.
 */
export function normalizeParamKeys<T>(manifest: T): T {
  if (typeof manifest !== "object" || manifest === null) return manifest;
  const m = manifest as unknown as { params?: unknown };
  if (!Array.isArray(m.params)) return manifest;
  const used = new Set<string>();
  const params = m.params.map((param: unknown, index: number) => {
    if (typeof param !== "object" || param === null) return param;
    const raw = (param as { key?: unknown }).key;
    if (typeof raw !== "string") return param;
    let key = raw
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^[^a-z]+/, "")
      .replace(/_+$/, "")
      .slice(0, 28);
    if (!key) key = `param_${index + 1}`;
    if (RESERVED.has(key)) key = `${key}_value`;
    let unique = key;
    for (let n = 2; used.has(unique); n++) unique = `${key}_${n}`;
    used.add(unique);
    return unique === raw ? param : { ...param, key: unique };
  });
  return { ...manifest, params } as T;
}

/** Problems with a manifest, in words for the model or the user; empty when fine. */
export function manifestProblems(manifest: unknown): string[] {
  if (typeof manifest !== "object" || manifest === null) {
    return ["The manifest must be an object."];
  }
  const m = manifest as Partial<CustomManifest>;
  const problems: string[] = [];
  if (typeof m.name !== "string" || !m.name.trim()) {
    problems.push("The manifest needs a name.");
  }
  if (typeof m.description !== "string" || !m.description.trim()) {
    problems.push("The manifest needs a description.");
  }
  if (!OUTPUT_KINDS.includes(m.output as OutputKind)) {
    problems.push(`output must be one of: ${OUTPUT_KINDS.join(", ")}.`);
  }
  if (
    m.edgeTables !== undefined &&
    (!Array.isArray(m.edgeTables) ||
      m.edgeTables.length === 0 ||
      !m.edgeTables.every((t) => typeof t === "string" && t.trim() !== ""))
  ) {
    problems.push("edgeTables must be a non-empty list of table names.");
  }
  const params = Array.isArray(m.params) ? m.params : null;
  if (!params) {
    problems.push("params must be a list (it may be empty).");
    return problems;
  }
  if (params.length > MAX_PARAMS) {
    problems.push(`At most ${MAX_PARAMS} parameters.`);
  }
  const seen = new Set<string>();
  params.forEach((param, index) => {
    const at = `Parameter ${index + 1}`;
    if (typeof param !== "object" || param === null) {
      problems.push(`${at} must be an object.`);
      return;
    }
    if (typeof param.key !== "string" || !KEY.test(param.key)) {
      problems.push(
        `${at}: key must be lower case letters, digits and underscores, starting with a letter.`
      );
    } else if (RESERVED.has(param.key)) {
      problems.push(`${at}: "${param.key}" is a reserved name.`);
    } else if (seen.has(param.key)) {
      problems.push(`${at}: "${param.key}" is used twice.`);
    } else {
      seen.add(param.key);
    }
    if (!Object.prototype.hasOwnProperty.call(PARAM_TYPES, param.type)) {
      problems.push(
        `${at}: type must be one of: ${Object.keys(PARAM_TYPES).join(", ")}.`
      );
    }
    if (typeof param.label !== "string" || !param.label.trim()) {
      problems.push(`${at}: label is missing.`);
    }
    for (const bound of ["min", "max"] as const) {
      const value = param[bound];
      if (value !== undefined && !Number.isFinite(value)) {
        problems.push(`${at}: ${bound} must be a number.`);
      }
    }
    if (param.default !== undefined) {
      const ok =
        param.type === "boolean"
          ? typeof param.default === "boolean"
          : param.type === "node" && typeof param.default === "string"
            ? param.default.trim() !== ""
            : typeof param.default === "number" &&
              Number.isFinite(param.default);
      if (!ok) problems.push(`${at}: default does not match its type.`);
    }
  });
  return problems;
}

/**
 * Parameter values as `run` receives them, in manifest order. Nodes must
 * already be indices. Returns a problem in words when a value is unusable.
 */
export function encodeArgs(
  params: readonly CustomParam[],
  values: Record<string, unknown>,
  nodeCount: number
): { ok: true; args: number[] } | { ok: false; problem: string } {
  const args: number[] = [];
  for (const param of params) {
    const raw = values[param.key] ?? param.default;
    if (raw === undefined) {
      return { ok: false, problem: `${param.label} is missing.` };
    }
    if (param.type === "boolean") {
      if (typeof raw !== "boolean") {
        return { ok: false, problem: `${param.label} must be true or false.` };
      }
      args.push(raw ? 1 : 0);
      continue;
    }
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      return { ok: false, problem: `${param.label} must be a number.` };
    }
    if (param.type !== "number" && !Number.isInteger(raw)) {
      return { ok: false, problem: `${param.label} must be a whole number.` };
    }
    if (param.type === "integer" && (raw < MIN_I32 || raw > MAX_I32)) {
      return {
        ok: false,
        problem: `${param.label} must be between ${MIN_I32} and ${MAX_I32}.`,
      };
    }
    if (param.type === "node" && (raw < 0 || raw >= nodeCount)) {
      return {
        ok: false,
        problem: `${param.label} is not a node of this graph.`,
      };
    }
    if (param.min !== undefined && raw < param.min) {
      return {
        ok: false,
        problem: `${param.label} must be at least ${param.min}.`,
      };
    }
    if (param.max !== undefined && raw > param.max) {
      return {
        ok: false,
        problem: `${param.label} must be at most ${param.max}.`,
      };
    }
    args.push(raw);
  }
  return { ok: true, args };
}
