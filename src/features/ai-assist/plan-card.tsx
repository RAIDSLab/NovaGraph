import {
  ArrowDown,
  ArrowUp,
  Check,
  CircleX,
  Hand,
  ListChecks,
  Loader2,
  Play,
  Plus,
  Square,
  Trash2,
} from "lucide-react";
import { useState } from "react";

import type { PlanStepRun, Turn } from "./conversation-store";
import {
  MAX_PLAN_MODE_STEPS,
  type PlanStep,
  type PlanStepKind,
} from "./tools/plan-tool";

import { Textarea } from "~/components/form/textarea";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

/** What a plan card can do; the panel carries it out. */
export type PlanActions = {
  /** Make a suggested plan editable, to approve and run. */
  edit: (turn: Turn) => void;
  setSteps: (turn: Turn, steps: readonly PlanStep[]) => void;
  /** Ask for a new plan with the user's feedback. */
  revise: (turn: Turn, feedback: string) => void;
  /** Approve (or continue) the plan. */
  run: (turn: Turn) => void;
  stop: (turn: Turn) => void;
  /** Query steps are possible (persistent workspace). */
  queries: boolean;
};

const SMALL = "h-7 gap-1.5 px-2.5 text-xs";

const KIND_LABEL: Record<PlanStepKind, string> = {
  algorithm: "Algorithm",
  query: "Query",
  explain: "Explanation",
};

const RUN_STATUS: Record<NonNullable<Turn["planRun"]>["status"], string> = {
  editing: "Waiting for your approval",
  running: "Running",
  waiting: "Waiting for you",
  done: "Done",
  failed: "Stopped at a failed step",
  stopped: "Stopped",
};

function StepIcon({ step, index }: { step: PlanStepRun; index: number }) {
  const base =
    "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px]";
  switch (step.status) {
    case "done":
      return (
        <span className={cn(base, "border-positive text-positive")}>
          <Check className="size-3" />
        </span>
      );
    case "running":
      return (
        <span className={cn(base, "border-primary text-primary")}>
          <Loader2 className="size-3 animate-spin" />
        </span>
      );
    case "waiting":
      return (
        <span className={cn(base, "border-warning text-warning")}>
          <Hand className="size-3" />
        </span>
      );
    case "failed":
      return (
        <span className={cn(base, "border-critical text-critical")}>
          <CircleX className="size-3" />
        </span>
      );
    default:
      return (
        <span className={cn(base, "border-border text-typography-tertiary")}>
          {index + 1}
        </span>
      );
  }
}

/** The plan before approval: every step can be changed, removed, moved or added. */
function PlanEditor({
  turn,
  steps,
  actions,
  busy,
}: {
  turn: Turn;
  steps: readonly PlanStepRun[];
  actions: PlanActions;
  busy: boolean;
}) {
  const [feedback, setFeedback] = useState("");
  const kinds: PlanStepKind[] = actions.queries
    ? ["algorithm", "query", "explain"]
    : ["algorithm", "explain"];
  const plain = steps.map(({ request, kind }) => ({ request, kind }));
  const set = (next: PlanStep[]) => actions.setSteps(turn, next);
  const change = (index: number, patch: Partial<PlanStep>) =>
    set(plain.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const move = (index: number, by: -1 | 1) => {
    const next = [...plain];
    const [step] = next.splice(index, 1);
    next.splice(index + by, 0, step);
    set(next);
  };
  const ready =
    steps.length > 0 && steps.every((step) => step.request.trim() !== "");

  return (
    <div className="space-y-2.5">
      <ol className="space-y-2">
        {steps.map((step, index) => (
          <li key={index} className="flex items-start gap-2">
            <StepIcon step={step} index={index} />
            <div className="min-w-0 flex-1 space-y-1">
              <Textarea
                value={step.request}
                onChange={(event) =>
                  change(index, { request: event.target.value })
                }
                aria-label={`Step ${index + 1}`}
                className="min-h-9 resize-none px-2 py-1.5 text-sm"
              />
              <div className="flex items-center gap-1">
                <select
                  value={step.kind}
                  onChange={(event) =>
                    change(index, { kind: event.target.value as PlanStepKind })
                  }
                  aria-label={`Step ${index + 1} kind`}
                  className="h-7 rounded-md border border-border bg-transparent px-1.5 text-xs text-typography-secondary"
                >
                  {kinds.map((kind) => (
                    <option key={kind} value={kind}>
                      {KIND_LABEL[kind]}
                    </option>
                  ))}
                </select>
                <span className="flex-1" />
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  title="Move up"
                  aria-label="Move up"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp className="size-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  title="Move down"
                  aria-label="Move down"
                  disabled={index === steps.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown className="size-3.5" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  title="Remove step"
                  aria-label="Remove step"
                  onClick={() => set(plain.filter((_, i) => i !== index))}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ol>
      {steps.length < MAX_PLAN_MODE_STEPS && (
        <Button
          size="sm"
          variant="ghost"
          className={SMALL}
          onClick={() =>
            set([...plain, { request: "", kind: kinds[0] ?? "algorithm" }])
          }
        >
          <Plus className="size-3.5" />
          Add step
        </Button>
      )}
      <p className="text-xs text-typography-secondary">
        When you approve, the steps run one after another: built-in algorithms
        and checked read-only queries run by themselves, and the model sees the
        results of these steps. A generated algorithm, or a step with missing
        inputs, waits for you. You can stop at any time.
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          className={SMALL}
          disabled={busy || !ready}
          onClick={() => actions.run(turn)}
        >
          <Play className="size-3.5" />
          Approve and run
        </Button>
      </div>
      <div className="flex items-end gap-1.5">
        <Textarea
          value={feedback}
          onChange={(event) => setFeedback(event.target.value)}
          placeholder="What should change? (optional)"
          aria-label="Feedback on the plan"
          className="min-h-9 flex-1 resize-none px-2 py-1.5 text-xs"
        />
        <Button
          size="sm"
          variant="outline"
          className={SMALL}
          disabled={busy || !feedback.trim()}
          onClick={() => {
            actions.revise(turn, feedback);
            setFeedback("");
          }}
        >
          Ask to revise
        </Button>
      </div>
    </div>
  );
}

/** An approved plan: each step's progress, with stop and continue. */
function PlanProgress({
  turn,
  actions,
  busy,
}: {
  turn: Turn;
  actions: PlanActions;
  busy: boolean;
}) {
  const run = turn.planRun!;
  const active = run.status === "running" || run.status === "waiting";
  return (
    <div className="space-y-2.5">
      <ol className="space-y-2">
        {run.steps.map((step, index) => (
          <li key={index} className="flex items-start gap-2">
            <StepIcon step={step} index={index} />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm break-words text-typography-primary">
                {step.request}
              </p>
              <p className="text-xs text-typography-tertiary">
                {KIND_LABEL[step.kind]}
              </p>
              {step.note && (
                <p
                  className={cn(
                    "text-xs",
                    step.status === "failed"
                      ? "text-typography-critical"
                      : "text-warning"
                  )}
                >
                  {step.note}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
      {run.note && !active && (
        <p className="text-xs text-typography-secondary">{run.note}</p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {active ? (
          <Button
            size="sm"
            variant="outline"
            className={SMALL}
            onClick={() => actions.stop(turn)}
          >
            <Square className="size-3 fill-current" />
            Stop the plan
          </Button>
        ) : run.status !== "done" ? (
          <Button
            size="sm"
            className={SMALL}
            disabled={busy}
            onClick={() => actions.run(turn)}
          >
            <Play className="size-3.5" />
            Continue the plan
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * A plan in plan mode. Before approval it can be edited or sent back for a
 * revision; after approval it shows each step as it is carried out.
 */
export function PlanCard({
  turn,
  actions,
  busy,
}: {
  turn: Turn;
  actions: PlanActions;
  busy: boolean;
}) {
  const run = turn.planRun;
  if (!run) return null;
  return (
    <div className="space-y-2.5">
      <p className="flex items-center gap-1.5 text-xs font-medium text-typography-tertiary">
        <ListChecks className="size-3.5 shrink-0 text-primary" />
        <span className="uppercase tracking-wide">
          Plan · {run.steps.length} step{run.steps.length === 1 ? "" : "s"}
        </span>
        <span className="font-normal normal-case tracking-normal">
          · {RUN_STATUS[run.status]}
        </span>
      </p>
      {run.status === "editing" ? (
        <PlanEditor
          turn={turn}
          steps={run.steps}
          actions={actions}
          busy={busy}
        />
      ) : (
        <PlanProgress turn={turn} actions={actions} busy={busy} />
      )}
    </div>
  );
}
