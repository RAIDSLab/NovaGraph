/**
 * A compiled algorithm dressed as a built-in one, so the existing dialog,
 * run, output drawer, colouring, result cards and run history all apply.
 * Results are turned into the same shapes built-ins produce: scores like a
 * centrality, labels like communities.
 */
import { AlertTriangle } from "lucide-react";

import type { CustomManifest, CustomParam } from "./contract";
import { encodeArgs, MAX_MEMORY_PAGES } from "./contract";
import type { AlgorithmDraft } from "./draft-tool";
import type { CustomOutput } from "./execute";
import { buildCsrGraph, type CsrGraph } from "./graph-input";
import type { CustomAlgorithmRunner } from "./runner";

import { NodeChipPanel } from "~/features/visualizer/algorithms/components/node-chip-panel";
import { NodeScoreResultsPanel } from "~/features/visualizer/algorithms/components/node-score-results-panel";
import {
  PartitionStats,
  PartitionView,
} from "~/features/visualizer/algorithms/components/partition-view";
import type {
  BaseGraphAlgorithm,
  GraphAlgorithmResult,
} from "~/features/visualizer/algorithms/implementations/types";
import { createAlgorithmSelectInput } from "~/features/visualizer/inputs/algorithms/select";
import { createNumberInput } from "~/features/visualizer/inputs/number";
import { createSwitchInput } from "~/features/visualizer/inputs/switch";
import type { InputType } from "~/features/visualizer/inputs";
import { OUTPUT_TABLE_CAP } from "~/features/visualizer/result-caps";
import {
  MODE,
  type BaseGraphAlgorithmResult,
  type ColorMap,
  type KuzuToIgraphParseResult,
} from "~/igraph/types";
import {
  parseMembershipResult,
  parseScoreResult,
  type CommunityGroup,
} from "~/igraph/utils/denseResult";

/** FNV-1a over the manifest and code: the same draft gets the same id. */
export function customAlgorithmId(draft: AlgorithmDraft): string {
  const text = JSON.stringify(draft.manifest) + "\n" + draft.code;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `custom-${hash.toString(36)}`;
}

function toInput(id: string, param: CustomParam): InputType {
  const common = {
    id: `${id}-${param.key}`,
    key: param.key,
    displayName: param.label,
    required: true,
  };
  switch (param.type) {
    case "boolean":
      return createSwitchInput({
        ...common,
        defaultValue: param.default === true,
      });
    case "node":
      // A name default is resolved to a node by the caller (AI assist prefill).
      return createAlgorithmSelectInput({ ...common, source: "nodes" });
    default:
      return createNumberInput({
        ...common,
        ...(typeof param.default === "number"
          ? { defaultValue: param.default }
          : {}),
        ...(param.min !== undefined ? { min: param.min } : {}),
        ...(param.max !== undefined ? { max: param.max } : {}),
        step: param.type === "integer" ? 1 : 0.001,
      });
  }
}

/** Node sizes from scores of any sign: min..max onto 5..30. */
function sizesFor(scores: Float64Array): Float32Array {
  let min = Infinity;
  let max = -Infinity;
  for (const x of scores) {
    if (x < min) min = x;
    if (x > max) max = x;
  }
  const sizes = new Float32Array(scores.length);
  if (min === max) return sizes.fill(5);
  const scale = Number.isFinite(max - min) ? 1 : 0.5;
  const lower = min * scale;
  const span = max * scale - lower;
  for (let i = 0; i < scores.length; i++) {
    sizes[i] = 5 + 25 * ((scores[i] * scale - lower) / span);
  }
  return sizes;
}

/** Where the custom algorithm's source came from when it was run. */
export type CustomAlgorithmSource = "ai" | "manual";

export type CustomResultData = {
  algorithm: string;
  custom: {
    name: string;
    description: string;
    output: CustomManifest["output"];
    /** Nothing proves that it computes what it says. */
    verified: false;
    /** AI assist draft, or written / edited in the Code tab. */
    source: CustomAlgorithmSource;
    /** The relationship tables it ran on; absent: the whole graph. */
    edgeTables?: string[];
  };
  /** node-scores, as for centralities: top rows plus the dense scores. */
  centralities?: { node: string; centrality: number }[];
  scores?: Float64Array;
  /** node-labels, as for communities. */
  communities?: CommunityGroup[];
  membership?: Int32Array;
  /** node-list, in order. */
  nodes?: string[];
  /** value. */
  value?: number;
  shownCount?: number;
  totalCount?: number;
  truncated?: boolean;
};

/** A custom output in the shape a built-in result of the same kind has. */
export function toAlgorithmResult(
  output: CustomOutput,
  parsed: KuzuToIgraphParseResult,
  manifest: CustomManifest,
  source: CustomAlgorithmSource = "ai"
): Omit<GraphAlgorithmResult<CustomResultData>, "type"> {
  return coverStore(denseResult(output, parsed, manifest, source), parsed);
}

/**
 * A result of a run on some tables, widened to every node of the store:
 * nodes outside those tables get no score (NaN) and no group (-1), not the
 * 0 of an empty slot, which reads as a real score or group 0.
 */
function coverStore(
  result: Omit<GraphAlgorithmResult<CustomResultData>, "type">,
  parsed: KuzuToIgraphParseResult
): Omit<GraphAlgorithmResult<CustomResultData>, "type"> {
  const total = parsed.storeNodeCount;
  const index = parsed.cosmographIndex;
  if (total === undefined || !index) return result;
  const inside = new Uint8Array(total);
  for (const i of index) if (i >= 0 && i < total) inside[i] = 1;
  const widen = <A extends Float64Array | Float32Array | Int32Array>(
    from: A,
    to: A,
    outside: number
  ): A => {
    to.fill(outside);
    for (let i = 0; i < total; i++) {
      if (inside[i] && i < from.length) to[i] = from[i];
    }
    return to;
  };
  const record = result as unknown as Record<string, unknown> & {
    data: Record<string, unknown>;
  };
  const data = { ...record.data };
  if (data.scores instanceof Float64Array) {
    data.scores = widen(data.scores, new Float64Array(total), NaN);
  }
  if (data.membership instanceof Int32Array) {
    data.membership = widen(data.membership, new Int32Array(total), -1);
  }
  const widened: Record<string, unknown> = { ...record, data };
  if (record.nodeSize instanceof Float32Array) {
    widened.nodeSize = widen(record.nodeSize, new Float32Array(total), 0);
  }
  if (record.nodeColor instanceof Float32Array) {
    widened.nodeColor = widen(record.nodeColor, new Float32Array(total), NaN);
  }
  return widened as unknown as Omit<
    GraphAlgorithmResult<CustomResultData>,
    "type"
  >;
}

function denseResult(
  output: CustomOutput,
  parsed: KuzuToIgraphParseResult,
  manifest: CustomManifest,
  source: CustomAlgorithmSource
): Omit<GraphAlgorithmResult<CustomResultData>, "type"> {
  const base = {
    algorithm: manifest.name,
    custom: {
      name: manifest.name,
      description: manifest.description,
      output: manifest.output,
      verified: false as const,
      source,
      ...(manifest.edgeTables?.length
        ? { edgeTables: [...manifest.edgeTables] }
        : {}),
    },
  };
  switch (output.kind) {
    case "node-scores": {
      const parsedResult = parseScoreResult(
        parsed,
        { scores: output.scores, sizes: sizesFor(output.scores), data: base },
        { listKey: "centralities", valueKey: "centrality", visual: "size" }
      );
      return parsedResult as Omit<
        GraphAlgorithmResult<CustomResultData>,
        "type"
      >;
    }
    case "node-labels": {
      const parsedResult = parseMembershipResult(
        parsed,
        { membership: output.labels, data: base },
        "communities"
      );
      return parsedResult as unknown as Omit<
        GraphAlgorithmResult<CustomResultData>,
        "type"
      >;
    }
    case "node-list": {
      const labels = parsed.labels ?? [];
      const ids = Array.from(
        output.nodes,
        (v) => parsed.IgraphToKuzuMap.get(v) ?? ""
      );
      const colorMap: ColorMap = {};
      ids.forEach((id, i) => {
        if (!id) return;
        colorMap[id] = 1;
        const next = ids[i + 1];
        if (next) {
          colorMap[`${id}-${next}`] = 1;
          colorMap[`${next}-${id}`] = 1;
        }
      });
      const nodes = Array.from(output.nodes, (v) => labels[v] ?? String(v));
      return {
        mode: MODE.COLOR_IMPORTANT,
        colorMap,
        data: {
          ...base,
          nodes: nodes.slice(0, OUTPUT_TABLE_CAP),
          shownCount: Math.min(nodes.length, OUTPUT_TABLE_CAP),
          totalCount: nodes.length,
          truncated: nodes.length > OUTPUT_TABLE_CAP,
        },
      };
    }
    case "value":
      return {
        mode: MODE.COLOR_SHADE_DEFAULT,
        colorMap: {},
        data: { ...base, value: output.value },
      };
  }
}

const KIND_LABEL: Record<CustomManifest["output"], string> = {
  "node-scores": "a score per node",
  "node-labels": "a group per node",
  "node-list": "a list of nodes",
  value: "one value",
};

/** What is known about an AI-generated algorithm's results. */
export const SAMPLE_RUN_NOTE =
  "It compiled and ran on a small sample graph, but nothing checked that it computes what it claims, so these numbers may be wrong.";

/** Manual Code-tab runs are not checked against a sample graph. */
export const MANUAL_RUN_NOTE =
  "Nothing checked that it computes what it claims, so these numbers may be wrong.";

/** "ROUTE", "ROUTE and SERVES": the tables in a sentence. */
export function tableList(tables: readonly string[]): string {
  return tables.length < 2
    ? (tables[0] ?? "")
    : `${tables.slice(0, -1).join(", ")} and ${tables.at(-1)}`;
}

function unverifiedMessage(source: CustomAlgorithmSource): string {
  if (source === "manual") {
    return `This algorithm was written in the Code tab. ${MANUAL_RUN_NOTE} Read the code before relying on them.`;
  }
  return `This algorithm was written by AI assist. ${SAMPLE_RUN_NOTE} Read its code in the Code tab before relying on them.`;
}

function CustomAlgorithmOutput(props: GraphAlgorithmResult<CustomResultData>) {
  const data = props.data;
  const source = data.custom.source ?? "ai";
  const groupNoun = { one: "group", many: "groups" };
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="shrink-0 space-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="font-medium text-sm text-positive">
            ✓ {data.custom.name} completed
          </p>
          <details className="group text-sm">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md border border-border-warn bg-warn-low px-2 py-0.5 text-warn-fore-low">
              <AlertTriangle className="size-3.5 shrink-0" />
              <span className="font-medium">Unverified result</span>
              <span className="text-xs group-open:hidden">· why?</span>
            </summary>
            <p className="mt-1 max-w-3xl rounded-md border border-border-warn bg-warn-low px-3 py-2 text-warn-fore-low">
              {unverifiedMessage(source)}
            </p>
          </details>
        </div>
        <p className="text-sm text-typography-secondary">
          {data.custom.description} Result: {KIND_LABEL[data.custom.output]}.
          {data.custom.edgeTables?.length
            ? ` Ran on the ${tableList(data.custom.edgeTables)} relationships and the nodes they connect; other nodes have no result.`
            : ""}
        </p>
        {data.communities && (
          <PartitionStats groups={data.communities} noun={groupNoun} />
        )}
      </div>
      {data.centralities && (
        <NodeScoreResultsPanel
          items={data.centralities.map((c) => ({
            node: c.node,
            score: c.centrality,
          }))}
          title="Scores"
          formatScore={(score) =>
            Number.isInteger(score) ? String(score) : score.toFixed(4)
          }
          totalCount={data.totalCount}
        />
      )}
      {data.communities && (
        <div className="flex min-h-0 flex-1 flex-col border-t border-t-border pt-3">
          <PartitionView groups={data.communities} noun={groupNoun} />
        </div>
      )}
      {data.nodes && (
        <div className="flex min-h-0 flex-1 flex-col border-t border-t-border pt-3">
          <NodeChipPanel
            title="Nodes"
            subtitle={`${(data.totalCount ?? data.nodes.length).toLocaleString()} in the order the algorithm returned them`}
            nodes={data.nodes}
            numbered
            note={
              data.truncated
                ? `Listing the first ${data.nodes.length.toLocaleString()} of ${(data.totalCount ?? 0).toLocaleString()}; the canvas highlights all of them.`
                : undefined
            }
          />
        </div>
      )}
      {data.value !== undefined && (
        <div className="border-t border-t-border pt-3">
          <div className="inline-flex flex-col rounded-md border border-border px-5 py-3">
            <span className="text-sm text-typography-secondary">
              {data.custom.name}
            </span>
            <span className="text-4xl font-semibold tabular-nums text-typography-primary">
              {formatValue(data.value)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

function formatValue(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString();
  return value.toPrecision(6);
}

/**
 * The graph's share of the module's memory: CSR in both directions plus the
 * output arrays. Above half the limit, an algorithm with its own per-node
 * arrays would run out of memory partway, so refuse before starting.
 */
export function estimateGraphBytes(csr: CsrGraph): number {
  const n = csr.nodeCount;
  const offsets = 2 * 4 * (n + 1);
  const edges = 12 * (csr.outTargets.length + csr.inTargets.length);
  const outputs = n * (8 + 4 + 4);
  return offsets + edges + outputs;
}

export function memoryProblem(csr: CsrGraph): string | null {
  const limit = MAX_MEMORY_PAGES * 65_536;
  const needed = estimateGraphBytes(csr);
  if (needed <= limit / 2) return null;
  const mb = (bytes: number) => Math.round(bytes / 2 ** 20);
  return `This graph is too large for a custom algorithm: the graph alone needs about ${mb(needed)} MB of the ${mb(limit)} MB a custom algorithm may use.`;
}

const csrCache = new WeakMap<KuzuToIgraphParseResult, CsrGraph>();
const csrOf = (parsed: KuzuToIgraphParseResult) => {
  let csr = csrCache.get(parsed);
  if (!csr) {
    csr = buildCsrGraph(parsed.IgraphInput);
    csrCache.set(parsed, csr);
  }
  return csr;
};

/**
 * The algorithm the dialog opens and runs. Running it compiles nothing: the
 * module was compiled and checked when it was drafted.
 */
export function toGraphAlgorithm(
  draft: AlgorithmDraft,
  wasm: Uint8Array,
  runner: CustomAlgorithmRunner,
  source: CustomAlgorithmSource = "ai"
): BaseGraphAlgorithm {
  const id = customAlgorithmId(draft);
  const { manifest } = draft;
  return {
    id,
    title: manifest.name,
    description: manifest.description,
    inputs: manifest.params.map((param) => toInput(id, param)),
    wasmFunction: async (controller, args: unknown[]) => {
      if (!controller) throw new Error("The graph engine is not ready.");
      // Only the tables it was written for: a node choice outside them is
      // not in this graph.
      const tables = manifest.edgeTables ?? [];
      const parsed = await controller.customAlgorithmGraph(tables);
      const csr = csrOf(parsed);
      const values: Record<string, unknown> = {};
      manifest.params.forEach((param, i) => {
        const raw = args[i];
        if (param.type === "node") {
          const index = parsed.KuzuToIgraphMap.get(String(raw));
          if (index === undefined)
            throw new Error(
              tables.length
                ? `${param.label}: choose a node that the ${tableList(tables)} relationships connect; this algorithm runs on those only.`
                : `${param.label}: choose a node of this graph.`
            );
          values[param.key] = index;
        } else {
          values[param.key] = raw;
        }
      });
      const room = memoryProblem(csr);
      if (room) throw new Error(room);
      const encoded = encodeArgs(manifest.params, values, csr.nodeCount);
      if (!encoded.ok) throw new Error(encoded.problem);
      const result = await runner.run({
        wasm,
        manifest,
        graph: csr,
        args: encoded.args,
        seed: 1,
        body: draft.code,
      });
      if (!result.ok) {
        throw new Error(
          `${result.error} (on this graph: ${csr.nodeCount} nodes, ${csr.edgeCount} edges)`
        );
      }
      return {
        type: "algorithm",
        ...toAlgorithmResult(result.output, parsed, manifest, source),
      } as BaseGraphAlgorithmResult & { type: "algorithm" };
    },
    output: (props) => (
      <CustomAlgorithmOutput
        {...(props as GraphAlgorithmResult<CustomResultData>)}
      />
    ),
  };
}
