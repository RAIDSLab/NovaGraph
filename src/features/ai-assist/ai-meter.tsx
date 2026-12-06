import { observer } from "mobx-react-lite";

import type { AiCallMeta, AiStatus } from "../../../shared/ai-protocol";

import type { Turn } from "./conversation-store";
import { ContextDetails, contextUsage } from "./context-meter";
import {
  level,
  planWindows,
  resetLabel,
  UsageDetails,
  USAGE_WARN_PERCENT,
} from "./usage-panel";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { cn } from "~/lib/utils";

function Bar({ percent }: { percent: number }) {
  return (
    <div className="h-[3px] w-7 overflow-hidden rounded-full bg-current/20">
      <div
        className={cn("h-full rounded-full bg-current", level(percent))}
        style={{ width: `${Math.max(4, Math.min(100, percent))}%` }}
      />
    </div>
  );
}

/**
 * One meter under the chat input: the context window on top and, when the
 * provider reports one, the plan limit below. Numbers appear only once
 * either one fills up; the popover has the details of both.
 */
const AiMeter = observer(function AiMeter({
  status,
  turns,
}: {
  status: AiStatus;
  turns: readonly Turn[];
}) {
  const context = contextUsage(turns);
  const plan = planWindows(status)[0];
  const calls: AiCallMeta[] = turns.flatMap((turn) => turn.trace?.calls ?? []);

  const lines = [`Context: ${context.percent}% used`];
  if (plan) {
    lines.push(
      `${plan.label} limit: ${plan.usedPercent}% used${plan.resetsAt ? `, ${resetLabel(plan.resetsAt)}` : ""}`
    );
  }
  const warn =
    context.percent >= USAGE_WARN_PERCENT ||
    (plan?.usedPercent ?? 0) >= USAGE_WARN_PERCENT;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex shrink-0 items-center gap-2 rounded-md px-1.5 py-1.5 text-xs text-typography-tertiary hover:bg-neutral-low hover:text-typography-primary data-[state=open]:bg-neutral-low"
          title={lines.join("\n")}
          aria-label={`Usage. ${lines.join(". ")}`}
        >
          <span className="flex flex-col gap-[3px]">
            <Bar percent={context.percent} />
            {plan && <Bar percent={plan.usedPercent} />}
          </span>
          {warn && (
            <span className="tabular-nums">
              {Math.max(context.percent, plan?.usedPercent ?? 0)}%
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        className="max-h-[70vh] w-80 space-y-3 overflow-y-auto text-xs text-typography-secondary"
      >
        <ContextDetails turns={turns} />
        <div className="space-y-3 border-t border-border pt-3">
          <UsageDetails status={status} calls={calls} />
        </div>
      </PopoverContent>
    </Popover>
  );
});

export default AiMeter;
