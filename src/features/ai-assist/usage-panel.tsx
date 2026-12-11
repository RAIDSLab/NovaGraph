import { Download, Trash2 } from "lucide-react";
import { observer } from "mobx-react-lite";

import type {
  AiCallMeta,
  AiPlanWindow,
  AiStatus,
} from "../../../shared/ai-protocol";

import { aiAssist } from "./ai-assist-store";

import { Button } from "~/components/ui/button";
import { downloadFile } from "~/features/visualizer/export/utils";
import { cn } from "~/lib/utils";

const n = (value: number) => value.toLocaleString();
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** `4,235 in (3,733 cached) · 275 out · 3.2 s`, or why counts are missing. */
export function describeCall(call: AiCallMeta) {
  const usage = call.usage;
  const tokens =
    usage && (usage.inputTokens !== null || usage.outputTokens !== null)
      ? `${n(usage.inputTokens ?? 0)} in${usage.cacheReadTokens ? ` (${n(usage.cacheReadTokens)} cached)` : ""} · ${n(usage.outputTokens ?? 0)} out`
      : "tokens not reported";
  return `${tokens} · ${seconds(call.latencyMs)}`;
}

/** `12.3k` for counts in the chat input's footer. */
export const compact = (value: number) =>
  value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)}M`
    : value >= 10_000
      ? `${Math.round(value / 1000)}k`
      : value >= 1000
        ? `${(value / 1000).toFixed(1)}k`
        : String(value);

/** Tokens over a list of model calls; unreported counts add nothing. */
export function callTotals(calls: readonly AiCallMeta[]) {
  let input = 0;
  let output = 0;
  let cached = 0;
  let reported = 0;
  for (const call of calls) {
    if (!call.usage) continue;
    reported += 1;
    input += call.usage.inputTokens ?? 0;
    output += call.usage.outputTokens ?? 0;
    cached += call.usage.cacheReadTokens ?? 0;
  }
  return { calls: calls.length, reported, input, output, cached };
}

/** "resets in 2 h 10 min" / "resets Fri 14:00". */
export function resetLabel(at: number | null) {
  if (at === null) return "";
  const ms = at - Date.now();
  if (ms <= 0) return "resets now";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `resets in ${minutes} min`;
  if (minutes < 24 * 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `resets in ${h} h${m ? ` ${m} min` : ""}`;
  }
  return `resets ${new Date(at).toLocaleString(undefined, {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

/** From here the footer shows usage numbers, not just the ring. */
export const USAGE_WARN_PERCENT = 70;

export const level = (percent: number) =>
  percent >= 90
    ? "text-critical"
    : percent >= USAGE_WARN_PERCENT
      ? "text-warn"
      : "text-primary";

function WindowRow({ window }: { window: AiPlanWindow }) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between gap-2">
        <span className="text-typography-primary">{window.label} limit</span>
        <span className="tabular-nums">{window.usedPercent}% used</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-neutral-low">
        <div
          className={cn(
            "h-full rounded-full bg-current",
            level(window.usedPercent)
          )}
          style={{ width: `${Math.min(100, window.usedPercent)}%` }}
        />
      </div>
      {window.resetsAt !== null && (
        <p className="text-typography-tertiary">
          {resetLabel(window.resetsAt)}
        </p>
      )}
    </div>
  );
}

/** Plan limits a local CLI reports (usually 5-hour first); none for APIs. */
export function planWindows(status: AiStatus): AiPlanWindow[] {
  return status.provider === "cli" ? (status.limits?.windows ?? []) : [];
}

/**
 * Plan limits, this conversation's tokens and the request log, which is
 * recorded in this browser only and holds model, token counts, timing and
 * outcome, never the question or the answer.
 */
export const UsageDetails = observer(function UsageDetails({
  status,
  calls,
}: {
  status: AiStatus;
  calls: readonly AiCallMeta[];
}) {
  const entries = aiAssist.usage;
  const t = aiAssist.usageTotals;
  const here = callTotals(calls);
  const windows = planWindows(status);

  return (
    <>
      {windows.length > 0 && (
        <section className="space-y-2">
          <p className="text-sm font-medium text-typography-primary">
            Plan usage
            {status.limits?.plan && (
              <span className="ml-1.5 font-normal text-typography-tertiary">
                {status.limits.plan}
              </span>
            )}
          </p>
          {windows.map((window) => (
            <WindowRow key={window.label} window={window} />
          ))}
          <p className="text-typography-tertiary">
            As the CLI reports it; updated after each answer.
          </p>
        </section>
      )}
      <section
        className={cn(
          "space-y-1.5",
          windows.length > 0 && "border-t border-border pt-3"
        )}
      >
        <p className="text-sm font-medium text-typography-primary">
          This conversation
        </p>
        {here.calls === 0 ? (
          <p>No requests yet.</p>
        ) : (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5">
            <dt>Model calls</dt>
            <dd className="text-right tabular-nums">{n(here.calls)}</dd>
            <dt>Input tokens</dt>
            <dd className="text-right tabular-nums">
              {n(here.input)}
              {here.cached > 0 && ` (${n(here.cached)} cached)`}
            </dd>
            <dt>Output tokens</dt>
            <dd className="text-right tabular-nums">{n(here.output)}</dd>
            {here.reported < here.calls && (
              <>
                <dt>Calls without counts</dt>
                <dd className="text-right tabular-nums">
                  {n(here.calls - here.reported)}
                </dd>
              </>
            )}
          </dl>
        )}
      </section>
      <section className="space-y-1.5 border-t border-border pt-3">
        <p className="text-sm font-medium text-typography-primary">
          All requests in this browser
        </p>
        {entries.length === 0 ? (
          <p>No requests yet.</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5">
              <dt>Requests / model calls</dt>
              <dd className="text-right tabular-nums">
                {n(t.requests)} / {n(t.calls)}
              </dd>
              <dt>Input tokens</dt>
              <dd className="text-right tabular-nums">{n(t.inputTokens)}</dd>
              <dt>Output tokens</dt>
              <dd className="text-right tabular-nums">{n(t.outputTokens)}</dd>
              <dt>Cache read / write</dt>
              <dd className="text-right tabular-nums">
                {n(t.cacheReadTokens)} / {n(t.cacheWriteTokens)}
              </dd>
              <dt>Errors</dt>
              <dd className="text-right tabular-nums">{n(t.errors)}</dd>
              <dt>Format problems</dt>
              <dd className="text-right tabular-nums">{n(t.violations)}</dd>
              <dt>Requests with a result</dt>
              <dd className="text-right tabular-nums">{n(t.resultsShared)}</dd>
              {t.unreported > 0 && (
                <>
                  <dt>No token counts</dt>
                  <dd className="text-right tabular-nums">{n(t.unreported)}</dd>
                </>
              )}
            </dl>
          </>
        )}
        {entries.length > 0 && (
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              className="flex-1 gap-1"
              onClick={() =>
                downloadFile(
                  aiAssist.exportUsage(),
                  "novagraph-ai-usage.json",
                  "application/json"
                )
              }
            >
              <Download className="size-3.5" />
              Export
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="gap-1"
              onClick={() => aiAssist.clearUsage()}
            >
              <Trash2 className="size-3.5" />
              Clear
            </Button>
          </div>
        )}
      </section>{" "}
    </>
  );
});
