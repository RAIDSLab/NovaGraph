import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronRight,
  CircleX,
  Code2,
  Copy,
  Lightbulb,
  Loader2,
  MessageSquareText,
  Paperclip,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { aiAssist } from "./ai-assist-store";
import type { AssistStage, AssistStep } from "./assistant";
import type { PlanStep } from "./tools/plan-tool";
import {
  resultLabel,
  SETTINGS_ERRORS,
  type ResultRecord,
  type Turn,
} from "./conversation-store";
import { NodePicker } from "./node-picker";
import { describeCall } from "./usage-panel";

import { Button } from "~/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import type { GraphNode } from "~/features/visualizer/types";
import { cn } from "~/lib/utils";

const STAGE_LABEL: Record<AssistStage, string> = {
  model: "Waiting for the model…",
  checking: "Checking the answer…",
  repairing: "Kuzu rejected the draft; asking the model to fix it…",
};

const REPLY_TITLE: Record<string, string> = {
  clarify: "Needs your input",
  out_of_scope: "Outside what AI assist can do",
  cannot_do: "Cannot do this",
  unformatted: "Reply",
};

/** Small buttons inside a card. Their icons need their own `size-*` class:
 * the button sizes any icon without one to 24px. */
const SMALL = "h-7 gap-1.5 px-2.5 text-xs";

export type TurnActions = {
  ask: (question: string) => void;
  openProposal: (turn: Turn) => void;
  applyQuery: (query: string) => void;
  appendToDraft: (text: string) => void;
  nodes: readonly GraphNode[];
  /** The result this turn's proposal produced, once it has run. */
  resultOf: (turn: Turn) => ResultRecord | null;
  /** Whether results may be sent to the model now. */
  sharing: boolean;
  /** Make this result the subject of the next question. */
  askAbout: (recordId: string) => void;
  explainResult: (recordId: string) => void;
  /** Only the newest turn offers options and the node picker. */
  latest: boolean;
};

/**
 * The first line of every reply: marks it as the assistant's, and says what
 * kind of answer it is.
 */
function Kind({
  label,
  status,
  icon,
}: {
  label: string;
  status?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <p className="flex items-center gap-1.5 text-xs font-medium text-typography-tertiary">
      {icon ?? <Sparkles className="size-3.5 shrink-0 text-primary" />}
      <span className="uppercase tracking-wide">{label}</span>
      {/* Spaces as text so the line reads "Query draft · not run". */}
      {status && <> · {status}</>}
    </p>
  );
}

function Findings({ items }: { items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="list-disc space-y-0.5 pl-4 text-sm text-typography-secondary">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

const STEP_ICON: Record<AssistStep["status"], ReactNode> = {
  ok: <Check className="mt-0.5 size-3 shrink-0 text-positive" />,
  warn: <AlertTriangle className="mt-0.5 size-3 shrink-0 text-warn" />,
  fail: <CircleX className="mt-0.5 size-3 shrink-0 text-typography-critical" />,
};

/** What the assistant did, the cost of each model call, and its reasoning. */
function Details({ turn }: { turn: Turn }) {
  const { steps, calls, reasoning } = turn.trace;
  if (steps.length === 0 && calls.length === 0 && reasoning.length === 0) {
    return null;
  }
  const summary = [
    steps.length > 0 && `${steps.length} steps`,
    calls.length > 0 &&
      `${calls.length} model ${calls.length === 1 ? "call" : "calls"}`,
    reasoning.length > 0 && "reasoning",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Collapsible className="group/details border-t border-border pt-2">
      <CollapsibleTrigger className="flex w-full items-center gap-1 text-xs text-typography-tertiary hover:text-typography-primary">
        <ChevronRight className="size-3 transition-transform group-data-[state=open]/details:rotate-90" />
        Details
        <span className="truncate">· {summary}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 pt-2 pl-4">
        {steps.length > 0 && (
          <ol className="space-y-1 text-xs text-typography-secondary">
            {steps.map((step, index) => (
              <li key={index} className="flex gap-1.5 break-words">
                {STEP_ICON[step.status]}
                <span className="min-w-0">{step.text}</span>
              </li>
            ))}
          </ol>
        )}
        {calls.length > 0 && (
          <ul className="space-y-0.5 text-xs text-typography-tertiary">
            {calls.map((call, index) => (
              <li key={index} className="break-words">
                Call {index + 1}: {describeCall(call)}
                {call.stopReason ? ` · ${call.stopReason}` : ""}
              </li>
            ))}
          </ul>
        )}
        {turn.trace.violations.length > 0 && (
          <p className="text-xs text-warn">
            Format problems: {turn.trace.violations.join(", ")}
          </p>
        )}
        {reasoning.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs font-medium text-typography-tertiary">
              Model reasoning
            </p>
            <pre className="max-h-60 overflow-y-auto rounded-md bg-neutral-low/60 p-2 whitespace-pre-wrap break-words font-sans text-xs text-typography-secondary">
              {reasoning.join("\n\n")}
            </pre>
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * The result a proposal produced, kept with its card: it can be explained or
 * asked about later, after other runs have replaced it on screen.
 */
function ResultRow({
  record,
  actions,
}: {
  record: ResultRecord;
  actions: TurnActions;
}) {
  const label = `${resultLabel(record)}${record.summary.shortened ? " (long lists cut for the model)" : ""}`;
  return (
    <div className="flex items-center gap-1 rounded-md bg-neutral-low/60 py-1 pr-1 pl-2">
      <Check className="size-3.5 shrink-0 text-positive" />
      <span
        className="min-w-0 flex-1 truncate text-xs text-typography-secondary"
        title={label}
      >
        {label}
      </span>
      {actions.sharing ? (
        <>
          <Button
            size="sm"
            variant="ghost"
            className={cn(SMALL, "px-2")}
            title="Ask the model to explain this result"
            onClick={() => actions.explainResult(record.id)}
          >
            <Lightbulb className="size-3.5" />
            Explain
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className={cn(SMALL, "px-2")}
            title="Make this result the subject of your next question"
            onClick={() => actions.askAbout(record.id)}
          >
            <MessageSquareText className="size-3.5" />
            Ask
          </Button>
        </>
      ) : (
        <span
          className="shrink-0 px-1 text-xs text-typography-tertiary"
          title="Turn on result sharing to explain or ask about it"
        >
          Sharing off
        </span>
      )}
    </div>
  );
}

function Reason({ text }: { text: string }) {
  if (!text) return null;
  return <p className="text-sm text-typography-primary">{text}</p>;
}

function Notes({ notes }: { notes: readonly string[] }) {
  if (notes.length === 0) return null;
  return (
    <ul className="space-y-0.5 text-xs text-warn">
      {notes.map((note, index) => (
        <li key={index} className="flex gap-1.5">
          <AlertTriangle className="mt-0.5 size-3 shrink-0" />
          <span>{note}</span>
        </li>
      ))}
    </ul>
  );
}

function RunState({ ran }: { ran: boolean }) {
  return ran ? (
    <span className="normal-case tracking-normal text-typography-positive">
      ran
    </span>
  ) : (
    <span className="normal-case tracking-normal">not run</span>
  );
}

const STEP_KIND: Record<PlanStep["kind"], string> = {
  algorithm: "algorithm",
  query: "query",
  explain: "explanation",
};

/**
 * The steps of a plan, in order. Each one is sent as its own question when
 * the user asks for it, so it gets the usual checks and the result of the
 * step before. Which steps were sent is remembered only while the panel is
 * open.
 */
function PlanSteps({
  steps,
  ask,
}: {
  steps: readonly PlanStep[];
  ask: (question: string) => void;
}) {
  const [sent, setSent] = useState<ReadonlySet<number>>(new Set());
  const next = steps.findIndex((_, index) => !sent.has(index));
  return (
    <ol className="space-y-2">
      {steps.map((step, index) => (
        <li key={index} className="flex items-start gap-2">
          <span
            className={cn(
              "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px]",
              sent.has(index)
                ? "border-positive text-positive"
                : index === next
                  ? "border-primary text-primary"
                  : "border-border text-typography-tertiary"
            )}
          >
            {sent.has(index) ? <Check className="size-3" /> : index + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-sm break-words text-typography-primary">
              {step.request}
            </p>
            <div className="flex items-center gap-2">
              <span className="text-xs text-typography-tertiary">
                {STEP_KIND[step.kind]}
              </span>
              <Button
                size="sm"
                variant={index === next ? "default" : "ghost"}
                className={SMALL}
                onClick={() => {
                  setSent((prev) => new Set(prev).add(index));
                  ask(step.request);
                }}
              >
                <ArrowRight className="size-3.5" />
                {sent.has(index) ? "Send again" : "Send this step"}
              </Button>
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Body({ turn, actions }: { turn: Turn; actions: TurnActions }) {
  if (turn.status === "running") {
    return (
      <Kind
        icon={
          <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
        }
        label="Working"
        status={
          <span className="normal-case tracking-normal">
            {STAGE_LABEL[turn.stage ?? "model"]}
          </span>
        }
      />
    );
  }

  if (turn.status !== "done" || !turn.outcome) {
    const cancelled = turn.status === "cancelled";
    const settings = !!turn.error && SETTINGS_ERRORS.has(turn.error.code);
    return (
      <div className="space-y-2">
        <p
          className={cn(
            "flex items-start gap-1.5 text-sm",
            cancelled ? "text-typography-secondary" : "text-typography-critical"
          )}
        >
          {!cancelled && <CircleX className="mt-0.5 size-4 shrink-0" />}
          {cancelled
            ? "Cancelled."
            : (turn.error?.message ?? "Something went wrong.")}
        </p>
        <div className="flex gap-1.5">
          {settings && (
            <Button
              size="sm"
              className={SMALL}
              onClick={() => aiAssist.openSettings()}
            >
              <Settings2 className="size-3.5" />
              Open settings
            </Button>
          )}
          <Button
            size="sm"
            variant={settings ? "ghost" : "outline"}
            className={SMALL}
            onClick={() => actions.ask(turn.question)}
          >
            <RotateCcw className="size-3.5" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const outcome = turn.outcome;
  switch (outcome.kind) {
    case "algorithm": {
      const record = actions.resultOf(turn);
      return (
        <div className="space-y-2.5">
          <Kind label="Algorithm" status={<RunState ran={!!record} />} />
          <p className="font-semibold text-typography-primary">
            {outcome.proposal.algorithm.title}
          </p>
          <Reason text={outcome.reason} />
          <Notes
            notes={[
              // Turns saved before warnings existed have none.
              ...(outcome.proposal.warnings ?? []),
              ...outcome.proposal.notes,
            ]}
          />
          {record ? (
            <>
              <ResultRow record={record} actions={actions} />
              <Button
                size="sm"
                variant="ghost"
                className={SMALL}
                onClick={() => actions.openProposal(turn)}
              >
                <SlidersHorizontal className="size-3.5" />
                Adjust and run again
              </Button>
            </>
          ) : (
            // The main action of the card: nothing runs until the user does
            // it here, so it is the one filled button while it is current.
            <Button
              size="sm"
              variant={actions.latest ? "default" : "outline"}
              className="w-full"
              onClick={() => actions.openProposal(turn)}
            >
              <SlidersHorizontal className="size-4" />
              Review and run
            </Button>
          )}
        </div>
      );
    }
    case "explanation":
      return (
        <div className="space-y-2.5">
          <Kind label={`About ${outcome.about}`} />
          <p className="text-sm text-typography-primary">{outcome.summary}</p>
          <Findings items={outcome.findings} />
          {outcome.nextSteps.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs text-typography-tertiary">Suggested next</p>
              <div className="flex flex-col gap-1">
                {outcome.nextSteps.map((step) => (
                  <Button
                    key={step.question}
                    size="sm"
                    variant="outline"
                    className="h-auto justify-start gap-1.5 py-1.5 text-left text-xs whitespace-normal"
                    title={step.question}
                    onClick={() => actions.ask(step.question)}
                  >
                    <ArrowRight className="size-3.5 text-primary" />
                    {step.label}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      );
    case "plan":
      return (
        <div className="space-y-2.5">
          <Kind label={`Plan · ${outcome.steps.length} steps`} />
          <Reason text={outcome.reason} />
          <p className="text-xs text-typography-secondary">
            Send the steps one at a time. Each one is checked like any other
            question, and you run it yourself.
          </p>
          <PlanSteps steps={outcome.steps} ask={actions.ask} />
        </div>
      );
    case "cypher": {
      const record = actions.resultOf(turn);
      return (
        <div className="space-y-2.5">
          <Kind label="Query draft" status={<RunState ran={!!record} />} />
          <Reason text={outcome.reason} />
          <div className="group/code relative">
            <pre className="max-h-48 overflow-auto rounded-md border border-border bg-neutral-low/60 p-2 pr-8 font-mono text-xs whitespace-pre-wrap break-words text-typography-primary">
              {outcome.query}
            </pre>
            <Button
              size="icon"
              variant="ghost"
              className="absolute top-1 right-1 size-6 opacity-60 group-hover/code:opacity-100 focus-visible:opacity-100"
              title="Copy query"
              aria-label="Copy query"
              onClick={() =>
                void navigator.clipboard
                  .writeText(outcome.query)
                  .then(() => toast.success("Query copied."))
                  .catch(() => toast.error("Could not copy the query."))
              }
            >
              <Copy className="size-3.5" />
            </Button>
          </div>
          {outcome.explanation && (
            <p className="text-xs text-typography-secondary">
              {outcome.explanation}
            </p>
          )}
          {outcome.warning && <Notes notes={[outcome.warning]} />}
          {record && <ResultRow record={record} actions={actions} />}
          {/* The newest draft is already in the editor, so this is not the
              card's main action: it restores the draft after edits, or
              brings back an older one. */}
          <Button
            size="sm"
            variant="outline"
            className={SMALL}
            title="Replace the query editor's contents with this draft"
            onClick={() => actions.applyQuery(outcome.query)}
          >
            <Code2 className="size-3.5" />
            Put in query editor
          </Button>
        </div>
      );
    }
    case "message":
      return (
        <div className="space-y-2.5">
          <Kind label={REPLY_TITLE[outcome.replyKind] ?? "Reply"} />
          <p className="text-sm whitespace-pre-wrap text-typography-primary">
            {outcome.text}
          </p>
          {actions.latest && outcome.options.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {outcome.options.map((option) => (
                <Button
                  key={option}
                  size="sm"
                  variant="outline"
                  className="h-auto rounded-full px-3 py-1 text-left text-xs whitespace-normal"
                  onClick={() => actions.ask(option)}
                >
                  {option}
                </Button>
              ))}
            </div>
          )}
          {actions.latest && outcome.needs === "nodes" && (
            <NodePicker nodes={actions.nodes} onPick={actions.appendToDraft} />
          )}
        </div>
      );
    case "error":
      return (
        <div className="space-y-2">
          <p className="flex items-start gap-1.5 text-sm text-typography-critical">
            <CircleX className="mt-0.5 size-4 shrink-0" />
            {outcome.message}
          </p>
          <Button
            size="sm"
            variant="outline"
            className={SMALL}
            onClick={() => actions.ask(turn.question)}
          >
            <RotateCcw className="size-3.5" />
            Retry
          </Button>
        </div>
      );
  }
}

/** What went to the model besides the question: result, earlier results, focus. */
function ContextLine({ turn }: { turn: Turn }) {
  const parts: string[] = [];
  if (turn.sharedResult) {
    parts.push(
      `${turn.context.pinned ? "Asked about" : "With"} ${turn.sharedResult.title} (${turn.sharedResult.chars.toLocaleString()} chars${turn.sharedResult.shortened ? ", shortened" : ""})`
    );
  }
  if (turn.context.earlierResults.length > 0) {
    parts.push(`Earlier: ${turn.context.earlierResults.join("; ")}`);
  }
  if (turn.context.focus.length > 0) {
    parts.push(`Focus: ${turn.context.focus.join(", ")}`);
  }
  if (parts.length === 0) return null;
  return (
    <ul className="flex max-w-full flex-col items-end gap-0.5 text-xs text-typography-tertiary">
      {parts.map((part) => (
        <li
          key={part}
          className="flex max-w-full items-center gap-1"
          title={part}
        >
          <Paperclip className="size-3 shrink-0" />
          <span className="truncate">{part}</span>
        </li>
      ))}
    </ul>
  );
}

/** One question and what came back, kept for the rest of the session. */
export function TurnCard({
  turn,
  actions,
}: {
  turn: Turn;
  actions: TurnActions;
}) {
  return (
    <li className="space-y-2">
      {/* The user's message: right-aligned, tinted, no frame. */}
      <div className="flex flex-col items-end gap-1 pl-8">
        <p className="rounded-2xl rounded-br-sm bg-primary-low px-3 py-2 text-sm whitespace-pre-wrap break-words text-typography-primary">
          {turn.question}
        </p>
        <ContextLine turn={turn} />
      </div>
      {/* The assistant's reply: full width, framed. */}
      <div
        className={cn(
          "space-y-2.5 rounded-xl border bg-surface/40 p-3",
          turn.status === "error" || turn.outcome?.kind === "error"
            ? "border-border-critical"
            : "border-border"
        )}
      >
        <Body turn={turn} actions={actions} />
        <Details turn={turn} />
      </div>
    </li>
  );
}
