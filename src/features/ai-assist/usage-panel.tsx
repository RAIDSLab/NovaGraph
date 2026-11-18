import { Download, Gauge, Trash2 } from "lucide-react";
import { observer } from "mobx-react-lite";

import type { AiCallMeta } from "../../../shared/ai-protocol";

import { aiAssist } from "./ai-assist-store";
import type { UsageEntry } from "./usage-log";

import { Button } from "~/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { downloadFile } from "~/features/visualizer/export/utils";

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

const OUTCOME_LABEL: Record<UsageEntry["outcome"], string> = {
  algorithm: "algorithm",
  cypher: "query",
  message: "reply",
  explanation: "explanation",
  plan: "plan",
  error: "error",
  cancelled: "cancelled",
};

/**
 * Totals and recent requests, recorded locally, behind a button in the AI
 * tab header. Entries hold model, token counts, timing and outcome only,
 * never the question or the answer.
 */
const UsageButton = observer(() => {
  const entries = aiAssist.usage;
  const t = aiAssist.usageTotals;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          title="Usage"
          aria-label="Usage"
        >
          <Gauge className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3 text-xs">
        <p className="text-sm font-medium text-typography-primary">Usage</p>
        {entries.length === 0 ? (
          <p className="text-typography-secondary">No requests yet.</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-typography-secondary">
              <dt>Requests / model calls</dt>
              <dd className="text-right">
                {n(t.requests)} / {n(t.calls)}
              </dd>
              <dt>Input tokens</dt>
              <dd className="text-right">{n(t.inputTokens)}</dd>
              <dt>Output tokens</dt>
              <dd className="text-right">{n(t.outputTokens)}</dd>
              <dt>Cache read / write</dt>
              <dd className="text-right">
                {n(t.cacheReadTokens)} / {n(t.cacheWriteTokens)}
              </dd>
              <dt>Errors</dt>
              <dd className="text-right">{n(t.errors)}</dd>
              <dt>Format problems</dt>
              <dd className="text-right">{n(t.violations)}</dd>
              <dt>Requests with a result</dt>
              <dd className="text-right">{n(t.resultsShared)}</dd>
              {t.unreported > 0 && (
                <>
                  <dt>No token counts</dt>
                  <dd className="text-right">{n(t.unreported)}</dd>
                </>
              )}
            </dl>
            <ul className="max-h-48 space-y-1 overflow-y-auto border-t border-border pt-2 text-typography-secondary">
              {entries.slice(0, 20).map((entry) => (
                <li key={entry.id} className="flex justify-between gap-2">
                  <span
                    className="truncate"
                    title={`${entry.model ?? ""} · ${new Date(entry.at).toLocaleString()}`}
                  >
                    {OUTCOME_LABEL[entry.outcome]}
                    {entry.detail ? ` (${entry.detail})` : ""}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {entry.inputTokens === null ? "–" : n(entry.inputTokens)} /{" "}
                    {entry.outputTokens === null ? "–" : n(entry.outputTokens)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="text-typography-tertiary">
          Recorded in this browser only. No questions or answers are stored.
        </p>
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
      </PopoverContent>
    </Popover>
  );
});

export default UsageButton;
