/**
 * Build a CustomManifest from the Code tab: name and output from the form,
 * parameters from `function run(...)`, with optional AI draft metadata merged
 * in when keys still match.
 */
import {
  MAX_PARAMS,
  manifestProblems,
  normalizeParamKeys,
  type CustomManifest,
  type CustomParam,
  type OutputKind,
  type ParamType,
} from "./contract";
import type { AlgorithmDraft } from "./draft-tool";

const AS_TYPES = {
  f64: "number",
  i32: "integer",
  bool: "boolean",
} as const;

type AsType = keyof typeof AS_TYPES;

/** i32 parameters that are treated as graph nodes in the dialog. */
const NODE_NAMES = new Set(["source", "target", "start", "end"]);

const isNodeParamName = (key: string) =>
  NODE_NAMES.has(key.toLowerCase()) || /node$/i.test(key);

const labelOf = (key: string) =>
  key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase());

const defaultFor = (type: ParamType): number | boolean | undefined => {
  if (type === "boolean") return false;
  if (type === "number" || type === "integer") return 0;
  return undefined;
};

/** AS type that a manifest parameter type compiles to. */
const asOf = (type: ParamType): AsType =>
  type === "number" ? "f64" : type === "boolean" ? "bool" : "i32";

export type ParseRunResult =
  | { ok: true; params: CustomParam[] }
  | { ok: false; problems: string[] };

/**
 * Read `function run(...): void` from the body. Returns problems when the
 * signature is missing or a parameter cannot be typed.
 */
export function parseRunSignature(code: string): ParseRunResult {
  const match = /(?:^|\n)\s*function\s+run\s*\(([^)]*)\)\s*:\s*void\b/.exec(
    code
  );
  if (!match) {
    return {
      ok: false,
      problems: [
        "Define `function run(...): void` (with a void return type) as the entry point.",
      ],
    };
  }
  const raw = match[1].trim();
  if (!raw) return { ok: true, params: [] };

  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length > MAX_PARAMS) {
    return {
      ok: false,
      problems: [`At most ${MAX_PARAMS} parameters.`],
    };
  }

  const params: CustomParam[] = [];
  const problems: string[] = [];
  for (const part of parts) {
    const typed = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(f64|i32|bool)\b/.exec(part);
    if (!typed) {
      problems.push(
        `Parameter "${part}" must look like \`name: f64\`, \`name: i32\`, or \`name: bool\`.`
      );
      continue;
    }
    const key = typed[1];
    const asType = typed[2] as AsType;
    let type: ParamType = AS_TYPES[asType];
    if (asType === "i32" && isNodeParamName(key)) type = "node";
    const param: CustomParam = {
      key,
      label: labelOf(key),
      type,
    };
    const value = defaultFor(type);
    if (value !== undefined) param.default = value;
    params.push(param);
  }
  if (problems.length) return { ok: false, problems };
  return { ok: true, params };
}

export type ManualEditorInput = {
  code: string;
  name: string;
  output: OutputKind;
  /** When set, labels/defaults/node types and edgeTables are taken from it. */
  ai?: { draft: AlgorithmDraft };
};

export type ManualManifestResult =
  | { ok: true; manifest: CustomManifest; draft: AlgorithmDraft }
  | { ok: false; problems: string[] };

/**
 * Manifest for the Code tab: form fields + `run` signature, with AI metadata
 * kept when parameter keys still line up.
 */
export function manualManifest(input: ManualEditorInput): ManualManifestResult {
  const parsed = parseRunSignature(input.code);
  if (!parsed.ok) return parsed;

  const aiParams = input.ai?.draft.manifest.params ?? [];
  const params = parsed.params.map((param) => {
    const fromAi = aiParams.find((p) => p.key === param.key);
    if (!fromAi) return param;
    // Same AssemblyScript type: keep the AI label, default, and (for i32) node.
    if (asOf(fromAi.type) !== asOf(param.type)) return param;
    return {
      ...param,
      type: fromAi.type,
      label: fromAi.label || param.label,
      ...(fromAi.default !== undefined ? { default: fromAi.default } : {}),
      ...(fromAi.min !== undefined ? { min: fromAi.min } : {}),
      ...(fromAi.max !== undefined ? { max: fromAi.max } : {}),
    };
  });

  const name =
    input.name.trim() ||
    input.ai?.draft.manifest.name.trim() ||
    "Custom algorithm";
  const description =
    input.ai?.draft.manifest.description.trim() ||
    "Algorithm written in the Code tab.";
  const edgeTables = input.ai?.draft.manifest.edgeTables;

  let manifest: CustomManifest = normalizeParamKeys({
    name,
    description,
    output: input.output,
    params,
    ...(edgeTables?.length ? { edgeTables: [...edgeTables] } : {}),
  });

  const problems = manifestProblems(manifest);
  if (problems.length) return { ok: false, problems };

  const draft: AlgorithmDraft = {
    manifest,
    code: input.code,
    explanation:
      input.ai?.draft.explanation ||
      "Compiled from the Code tab for this graph.",
    ...(input.ai?.draft.reason ? { reason: input.ai.draft.reason } : {}),
    ...(input.ai?.draft.task ? { task: input.ai.draft.task } : {}),
  };
  return { ok: true, manifest, draft };
}
