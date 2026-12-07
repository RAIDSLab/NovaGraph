import type {
  AiCallMeta,
  AiErrorCode,
  AiProviderKind,
} from "../../../shared/ai-protocol";

import type { AssistOutcome, AssistTrace, FormatViolation } from "./assistant";

/**
 * One AI assist request as recorded for the user: which model, how many
 * tokens, how long, what came out. It holds no content: not the question,
 * not the reply, not the schema. That keeps the log safe to persist and to
 * export.
 */
export type UsageEntry = {
  id: string;
  /** ISO time the request started. */
  at: string;
  provider: AiProviderKind | null;
  model: string | null;
  local: boolean;
  rulesVersion: number;
  formatVersion: number;
  workspace: "persistent" | "in-memory";
  outcome:
    | "algorithm"
    | "cypher"
    | "message"
    | "explanation"
    | "plan"
    | "custom-algorithm"
    | "result-request"
    | "walkthrough"
    | "error"
    | "cancelled";
  /** Algorithm id, reply kind, or error code, depending on the outcome. */
  detail: string | null;
  /** Model calls made: 1, or 2 with a query repair. */
  calls: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  /** Time spent in provider calls, as measured by the AI frame. */
  modelMs: number;
  /** End to end, including local checks. */
  totalMs: number;
  repairs: number;
  violations: FormatViolation[];
  /**
   * Size of the result summary sent with the request, or 0 when no result
   * was sent. Records that data left the browser, not what it was.
   */
  resultChars: number;
};

export type UsageTotals = {
  requests: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  /** Requests where the provider reported no token counts at all. */
  unreported: number;
  errors: number;
  violations: number;
  /** Requests that included a result summary. */
  resultsShared: number;
};

/** Sum of the reported values, or null when no call reported one. */
function sum(
  calls: readonly AiCallMeta[],
  field: keyof NonNullable<AiCallMeta["usage"]>
) {
  let total: number | null = null;
  for (const call of calls) {
    const value = call.usage?.[field];
    if (typeof value === "number") total = (total ?? 0) + value;
  }
  return total;
}

function outcomeDetail(outcome: AssistOutcome): string | null {
  switch (outcome.kind) {
    case "algorithm":
      return outcome.proposal.algorithm.id;
    case "message":
      return outcome.replyKind;
    case "cypher":
      return outcome.warning ? "unplannable" : "planned";
    case "explanation":
      return outcome.nextSteps.length
        ? `${outcome.nextSteps.length} next steps`
        : null;
    case "plan":
      return `${outcome.steps.length} steps`;
    case "custom-algorithm":
      return outcome.draft.manifest.output;
    case "result-request":
      return `result ${outcome.result}`;
    case "error":
      return null;
  }
}

export function buildUsageEntry(input: {
  id: string;
  startedAt: Date;
  totalMs: number;
  status: {
    provider: AiProviderKind | null;
    model: string | null;
    local: boolean;
  };
  rulesVersion: number;
  formatVersion: number;
  persistent: boolean;
  trace: AssistTrace;
  result:
    | { outcome: AssistOutcome }
    /** A walkthrough of an earlier draft; the draft's kind as detail. */
    | { walkthrough: string }
    | { error: AiErrorCode | "timeout" | "not-connected" | "unknown" };
  /** Time the frame reported for a call that failed, if any. */
  failedCallMs?: number;
  /** Characters of result summary included in the request, if any. */
  resultChars?: number;
}): UsageEntry {
  const { trace } = input;
  const calls = trace.calls;
  let outcome: UsageEntry["outcome"];
  let detail: string | null;
  if ("outcome" in input.result) {
    outcome = input.result.outcome.kind;
    detail = outcomeDetail(input.result.outcome);
  } else if ("walkthrough" in input.result) {
    outcome = "walkthrough";
    detail = input.result.walkthrough;
  } else {
    outcome = input.result.error === "cancelled" ? "cancelled" : "error";
    detail = input.result.error;
  }
  const lastModel = calls.at(-1)?.model ?? null;
  return {
    id: input.id,
    at: input.startedAt.toISOString(),
    provider: input.status.provider,
    model: lastModel || input.status.model,
    local: input.status.local,
    rulesVersion: input.rulesVersion,
    formatVersion: input.formatVersion,
    workspace: input.persistent ? "persistent" : "in-memory",
    outcome,
    detail,
    calls: calls.length + (input.failedCallMs === undefined ? 0 : 1),
    inputTokens: sum(calls, "inputTokens"),
    outputTokens: sum(calls, "outputTokens"),
    cacheReadTokens: sum(calls, "cacheReadTokens"),
    cacheWriteTokens: sum(calls, "cacheWriteTokens"),
    modelMs:
      calls.reduce((total, c) => total + c.latencyMs, 0) +
      (input.failedCallMs ?? 0),
    totalMs: Math.round(input.totalMs),
    repairs: trace.repairs,
    violations: [...trace.violations],
    resultChars: input.resultChars ?? 0,
  };
}

export function totals(entries: readonly UsageEntry[]): UsageTotals {
  const result: UsageTotals = {
    requests: entries.length,
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    unreported: 0,
    errors: 0,
    violations: 0,
    resultsShared: 0,
  };
  for (const entry of entries) {
    result.calls += entry.calls;
    result.inputTokens += entry.inputTokens ?? 0;
    result.outputTokens += entry.outputTokens ?? 0;
    result.cacheReadTokens += entry.cacheReadTokens ?? 0;
    result.cacheWriteTokens += entry.cacheWriteTokens ?? 0;
    if (
      entry.calls > 0 &&
      entry.inputTokens === null &&
      entry.outputTokens === null
    ) {
      result.unreported++;
    }
    if (entry.outcome === "error") result.errors++;
    if (entry.violations.length > 0) result.violations++;
    if ((entry.resultChars ?? 0) > 0) result.resultsShared++;
  }
  return result;
}

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const USAGE_STORAGE_KEY = "novagraph.ai-assist.usage";
export const USAGE_LOG_LIMIT = 500;

const isEntry = (value: unknown): value is UsageEntry =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as UsageEntry).id === "string" &&
  typeof (value as UsageEntry).at === "string" &&
  Array.isArray((value as UsageEntry).violations);

/**
 * Most recent first, capped at `USAGE_LOG_LIMIT`. Kept in the app origin's
 * localStorage (it holds no content), and in memory when storage is not
 * available.
 */
export class UsageLog {
  private entries: UsageEntry[];

  constructor(private readonly storage: StorageLike | null) {
    this.entries = this.read();
  }

  private read(): UsageEntry[] {
    try {
      const raw = this.storage?.getItem(USAGE_STORAGE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter(isEntry).slice(0, USAGE_LOG_LIMIT)
        : [];
    } catch {
      return [];
    }
  }

  private write() {
    try {
      this.storage?.setItem(USAGE_STORAGE_KEY, JSON.stringify(this.entries));
    } catch {
      // Quota or private mode: the in-memory log still works this session.
    }
  }

  list(): readonly UsageEntry[] {
    return this.entries;
  }

  add(entry: UsageEntry) {
    this.entries = [entry, ...this.entries].slice(0, USAGE_LOG_LIMIT);
    this.write();
  }

  clear() {
    this.entries = [];
    try {
      this.storage?.removeItem(USAGE_STORAGE_KEY);
    } catch {
      // Nothing stored.
    }
  }

  /** JSON for download: the entries plus their totals. */
  export(): string {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        totals: totals(this.entries),
        entries: this.entries,
      },
      null,
      2
    );
  }
}
