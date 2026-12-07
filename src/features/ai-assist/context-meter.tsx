import { observer } from "mobx-react-lite";

import { aiAssist } from "./ai-assist-store";
import type { ContextReport } from "./context-window";
import type { Turn } from "./conversation-store";

import { cn } from "~/lib/utils";

const n = (value: number) => value.toLocaleString();

const SOURCE_NOTE: Record<ContextReport["windowSource"], string> = {
  model: "as reported for this model",
  known: "known for this model family",
  assumed: "assumed: the model did not report its window",
};

const PARTS: {
  key: keyof ContextReport["parts"];
  label: string;
  className: string;
}[] = [
  { key: "rules", label: "Rules and tools", className: "bg-primary/40" },
  {
    key: "workspace",
    label: "Workspace, schema and examples",
    className: "bg-primary/60",
  },
  { key: "conversation", label: "Conversation", className: "bg-primary" },
  {
    key: "question",
    label: "Question, results and focus",
    className: "bg-warn",
  },
];

/** How full the model's context window is, for the footer meter. */
export function contextUsage(turns: readonly Turn[]) {
  const latest = [...turns].reverse().find((turn) => turn.trace.context);
  const report = latest?.trace.context ?? null;
  const window = aiAssist.contextWindow;
  const counted = latest?.trace.calls.at(-1)?.usage?.inputTokens ?? null;
  const used = counted ?? report?.total ?? 0;
  const percent = Math.round((used / window.tokens) * 100);
  return { report, window, counted, used, percent };
}

/**
 * How full the model's context window is with this conversation, as in an
 * agent: the whole conversation goes with each question, so it grows turn
 * by turn. The number is the provider's own count for the latest request
 * when it reports one, else the app's estimate; the breakdown is always
 * estimated, from the characters each part takes.
 */
export const ContextDetails = observer(function ContextDetails({
  turns,
}: {
  turns: readonly Turn[];
}) {
  const { report, window, counted, used, percent } = contextUsage(turns);
  const questions = turns.filter((turn) => turn.status === "done").length;

  return (
    <>
      <section className="space-y-1">
        <p className="text-sm font-medium text-typography-primary">
          Context window
        </p>
        <p>
          <span className="tabular-nums text-typography-primary">
            {n(used)}
          </span>{" "}
          of {n(window.tokens)} tokens ({percent}%)
          {counted === null && report ? ", estimated" : ""}
        </p>
        <p className="text-typography-tertiary">
          Window size {SOURCE_NOTE[window.source]}.
        </p>
      </section>
      {report ? (
        <section className="space-y-2 border-t border-border pt-3">
          <p className="text-typography-tertiary">
            The latest question, by part (estimated)
          </p>
          <div className="flex h-2 overflow-hidden rounded-full bg-neutral-low">
            {PARTS.map((part) => (
              <div
                key={part.key}
                className={part.className}
                style={{
                  width: `${(report.parts[part.key] / window.tokens) * 100}%`,
                }}
              />
            ))}
          </div>
          <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-0.5">
            {PARTS.map((part) => (
              <div key={part.key} className="contents">
                <span className={cn("size-2 rounded-sm", part.className)} />
                <dt>{part.label}</dt>
                <dd className="text-right tabular-nums">
                  {n(report.parts[part.key])}
                </dd>
              </div>
            ))}
          </dl>
          <p>
            Conversation: {report.turns.full} turn
            {report.turns.full === 1 ? "" : "s"} in full
            {report.turns.brief > 0 &&
              `, ${report.turns.brief} shortened to one line`}
            {report.turns.omitted > 0 &&
              `, ${report.turns.omitted} left out to fit`}
            .
          </p>
          <p className="text-typography-tertiary">
            Estimates use{" "}
            {report.calibrated
              ? `${report.charsPerToken.toFixed(1)} characters per token, measured on this model's replies`
              : `${report.charsPerToken} characters per token until the model reports a count`}
            .
          </p>
        </section>
      ) : (
        <p className="border-t border-border pt-3">
          {questions === 0
            ? "No question yet in this conversation."
            : "No size was recorded for these turns."}
        </p>
      )}{" "}
    </>
  );
});
