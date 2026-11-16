import type { AiToolCall } from "../../../shared/ai-protocol";

import { resolveNodeByName, type NodeLike } from "./resolve-node";
import {
  findAlgorithmByToolName,
  isModelFillable,
  type AlgorithmLike,
} from "./tools/algorithm-tools";

import type { InputType } from "~/features/visualizer/inputs";

export type AlgorithmProposal<T extends AlgorithmLike = AlgorithmLike> = {
  algorithm: T;
  /** Values that passed validation, keyed by input `key`. */
  values: Record<string, unknown>;
  /** What was left out or could not be used, in words for the user. */
  notes: string[];
};

export type ProposalResult<T extends AlgorithmLike = AlgorithmLike> =
  | { ok: true; proposal: AlgorithmProposal<T> }
  | { ok: false; message: string };

type Read<T> = { ok: true; value: T } | { ok: false; note: string };

function readNumber(
  input: Extract<InputType, { type: "number" }>,
  raw: unknown
): Read<number> {
  const value = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { ok: false, note: `${input.displayName} was not a number.` };
  }
  if (input.min !== undefined && value < input.min) {
    return {
      ok: false,
      note: `${input.displayName} must be at least ${input.min}.`,
    };
  }
  if (input.max !== undefined && value > input.max) {
    return {
      ok: false,
      note: `${input.displayName} must be at most ${input.max}.`,
    };
  }
  return { ok: true, value };
}

function readNode(
  displayName: string,
  raw: unknown,
  nodes: readonly NodeLike[]
): Read<string> {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, note: `${displayName} was not given as a node name.` };
  }
  const resolution = resolveNodeByName(raw, nodes);
  if (resolution.status === "unique") {
    return { ok: true, value: resolution.node.id };
  }
  return {
    ok: false,
    note:
      resolution.status === "none"
        ? `No node named "${raw}" was found for ${displayName}.`
        : `Several nodes match "${raw}" for ${displayName}; pick the one you mean.`,
  };
}

/**
 * Turn a model's tool call into values for the algorithm dialog. The model's
 * output is never trusted: unknown algorithms are rejected, every parameter
 * is checked against the algorithm's own input definition, and node names are
 * resolved against the loaded graph. Anything that fails is dropped and
 * explained, never guessed.
 */
export function interpretAlgorithmCall<T extends AlgorithmLike>(
  call: AiToolCall,
  algorithms: readonly T[],
  nodes: readonly NodeLike[]
): ProposalResult<T> {
  const algorithm = findAlgorithmByToolName(call.name, algorithms);
  if (!algorithm) {
    return {
      ok: false,
      message: "The model chose an algorithm that does not exist.",
    };
  }
  const args =
    typeof call.input === "object" && call.input !== null
      ? (call.input as Record<string, unknown>)
      : {};

  const values: Record<string, unknown> = {};
  const notes: string[] = [];
  const known = new Set(algorithm.inputs.map((input) => input.key));
  for (const key of Object.keys(args)) {
    if (!known.has(key)) notes.push(`Ignored unknown parameter "${key}".`);
  }

  for (const input of algorithm.inputs) {
    const raw = args[input.key];
    if (raw === undefined || raw === null || !isModelFillable(input)) continue;

    if (input.type === "number") {
      const result = readNumber(input, raw);
      if (result.ok) values[input.key] = result.value;
      else notes.push(result.note);
    } else if (input.type === "switch") {
      if (typeof raw === "boolean") values[input.key] = raw;
      else notes.push(`${input.displayName} was not true or false.`);
    } else if (input.type === "text") {
      if (typeof raw === "string") values[input.key] = raw;
      else notes.push(`${input.displayName} was not text.`);
    } else if (input.type === "algorithm-select") {
      if (input.multiple) {
        const names = Array.isArray(raw) ? raw : [raw];
        const ids: string[] = [];
        for (const name of names) {
          const result = readNode(input.displayName, name, nodes);
          if (result.ok) {
            if (!ids.includes(result.value)) ids.push(result.value);
          } else notes.push(result.note);
        }
        if (ids.length > 0) values[input.key] = ids;
      } else {
        const result = readNode(input.displayName, raw, nodes);
        if (result.ok) values[input.key] = result.value;
        else notes.push(result.note);
      }
    }
  }

  return { ok: true, proposal: { algorithm, values, notes } };
}
