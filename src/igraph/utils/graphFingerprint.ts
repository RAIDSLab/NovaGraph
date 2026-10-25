import type { IgraphInput, KuzuToIgraphParseResult } from "../types";

const FNV32_OFFSET_BASIS = 0x811c9dc5;
const FNV32_PRIME = 0x01000193;
const floatScratch = new Float64Array(1);
const uintScratch = new Uint32Array(floatScratch.buffer);

const fnvUpdate = (hash: number, value: number): number =>
  Math.imul(hash ^ (value >>> 0), FNV32_PRIME) >>> 0;

const hashFloat64 = (hash: number, value: number): number => {
  floatScratch[0] = Number.isFinite(value) ? value : 0;
  let next = fnvUpdate(hash, uintScratch[0]);
  next = fnvUpdate(next, uintScratch[1]);
  return next;
};

/** Topology only: |V| + edge endpoints + weights. Does not include directedness. */
export const computeTopologyFingerprint = (
  src: Int32Array,
  dst: Int32Array,
  weight: Float64Array | Float32Array | undefined,
  nodeCount: number
): string => {
  let hash = FNV32_OFFSET_BASIS;

  hash = fnvUpdate(hash, nodeCount);
  hash = fnvUpdate(hash, src.length);

  for (let i = 0; i < src.length; i++) {
    hash = fnvUpdate(hash, src[i]);
    hash = fnvUpdate(hash, dst[i]);
    if (weight) {
      hash = hashFloat64(hash, weight[i] ?? 0);
    }
  }

  return hash.toString(16);
};

export const computeTopologyFingerprintFromInput = (
  input: Pick<IgraphInput, "nodes" | "src" | "dst" | "weight">
): string =>
  computeTopologyFingerprint(input.src, input.dst, input.weight, input.nodes);

/** @deprecated Prefer topology fingerprint; directedness is tracked separately. */
export const computeGraphFingerprint = (
  parseResult: KuzuToIgraphParseResult
): string => {
  const input = parseResult.IgraphInput;
  const topology = computeTopologyFingerprintFromInput(input);
  return `${topology}:${input.directed ? "d" : "u"}`;
};
