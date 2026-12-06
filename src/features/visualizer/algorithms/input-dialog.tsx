import { cloneElement, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import type { GraphNode } from "../types";
import InputComponent, {
  createEmptyInputResults,
  type InputType,
} from "../inputs";
import type VisualizerStore from "../store";
import { useStore } from "../hooks/use-store";

import type {
  BaseGraphAlgorithm,
  BaseGraphAlgorithmResult,
} from "./implementations";
import { buildParamLabel } from "./param-label";

import { SidebarMenuButton } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";
import { Separator } from "~/components/ui/separator";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import { Button } from "~/components/ui/button";
import { useLoading } from "~/components/ui/loading";
import {
  ALGORITHM_RENDER_DONE_EVENT,
  ALGORITHM_RUN_STATE_EVENT,
  type AlgorithmRenderDoneDetail,
} from "~/features/visualizer/renderer/events";
import {
  computePrimaryPreparedInvokeMs,
  emptyBenchmarkTiming,
  isBenchmarkTimingEnabled,
  logBenchmarkTiming,
} from "~/igraph/benchmark-timing";

const RENDER_DONE_TIMEOUT_MS = 15_000;

const summarizeTypedArrays = (_key: string, value: unknown) =>
  ArrayBuffer.isView(value) && !(value instanceof DataView)
    ? `<${value.constructor.name} length=${(value as unknown as ArrayLike<number>).length}>`
    : value;

const waitForRenderDone = (runId: string): Promise<void> =>
  new Promise((resolve) => {
    let resolved = false;

    const cleanup = () => {
      window.removeEventListener(ALGORITHM_RENDER_DONE_EVENT, onRenderDone);
      window.clearTimeout(timeout);
    };

    const finish = () => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve();
    };

    const onRenderDone = (event: Event) => {
      const detail =
        (event as CustomEvent<AlgorithmRenderDoneDetail>).detail ?? null;
      if (detail?.runId === runId) {
        finish();
      }
    };

    const timeout = window.setTimeout(finish, RENDER_DONE_TIMEOUT_MS);
    window.addEventListener(ALGORITHM_RENDER_DONE_EVENT, onRenderDone);
  });

/**
 * Values proposed from outside the dialog (AI assist). The dialog opens by
 * itself with them filled in and has no trigger button; nothing runs until
 * the user submits.
 */
export type InputDialogPrefill = {
  values: Record<string, unknown>;
  /** Why this algorithm was proposed, in the words of whoever proposed it. */
  reason?: string;
  /** Shown above the inputs: what was left out and why. */
  notes?: string[];
  /** Shown first, as a caution: the algorithm does not suit this graph. */
  warnings?: string[];
  onClose: () => void;
  /**
   * Run as soon as every input is valid, without waiting for the user (a
   * step of a plan the user approved in AI assist).
   */
  autoRun?: boolean;
  /** `autoRun` could not start: some input still needs the user. */
  onNeedsInput?: () => void;
  /** A run started from this dialog ended: null, or the error message. */
  onFinished?: (error: string | null) => void;
  /** The dialog was closed without running. */
  onCancel?: () => void;
};

/** Proposed values replace the inputs' defaults, so each input validates them as its own. */
function withPrefilledDefaults(
  inputs: InputType[],
  values: Record<string, unknown>
): InputType[] {
  return inputs.map((input) =>
    input.key in values
      ? ({ ...input, defaultValue: values[input.key] } as InputType)
      : input
  );
}

export default function InputDialog({
  controller,
  algorithm,
  nodes,
  setActiveAlgorithm: _setActiveAlgorithm,
  setActiveResponse: _setActiveResponse,
  separator = false,
  prefill,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  controller: VisualizerStore["controller"];
  algorithm: BaseGraphAlgorithm;
  nodes: GraphNode[];
  setActiveAlgorithm: (a: BaseGraphAlgorithm | null) => void;
  setActiveResponse: (a: BaseGraphAlgorithmResult | null) => void;
  separator?: boolean;
  prefill?: InputDialogPrefill;
}) {
  // Hooks
  const { startLoading, stopLoading } = useLoading();
  const { commitAlgorithmRun, database } = useStore();
  const nodesById = database.graph.nodesMap;

  // States
  const inputs = useMemo(
    () =>
      prefill
        ? withPrefilledDefaults(algorithm.inputs, prefill.values)
        : algorithm.inputs,
    [algorithm, prefill]
  );
  const [open, setOpenState] = useState(!!prefill);
  const [inputResults, setInputResults] = useState(() =>
    createEmptyInputResults(inputs)
  );

  // Set while a run closes the dialog, so closing is not taken as cancel.
  const submitting = useRef(false);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    if (!next) {
      if (!submitting.current) prefill?.onCancel?.();
      prefill?.onClose();
    }
  };

  // Memoised values
  const isReadyToSubmit = useMemo(
    () => Object.values(inputResults).every((v) => v.success),
    [inputResults, algorithm]
  );

  const handleSubmit = () => {
    if (!controller) return;
    const finished = prefill?.onFinished;

    // Don't run when there's no nodes
    if (nodes.length === 0) {
      throw new Error(
        "Cannot run algorithm — no nodes found. Try adding some nodes first"
      );
    }

    submitting.current = true;
    setOpen(false);
    submitting.current = false;
    setInputResults(createEmptyInputResults(algorithm.inputs));
    startLoading("Running Algorithm");
    const runId = `algo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const renderDonePromise = waitForRenderDone(runId);

    window.dispatchEvent(
      new CustomEvent(ALGORITHM_RUN_STATE_EVENT, {
        detail: { running: true, runId },
      })
    );

    void (async () => {
      const t5Start = performance.now();
      try {
        const args = algorithm.inputs.map(
          (input) => inputResults[input.key].value
        );
        console.log(
          `[Algorithm Input] ${algorithm.title}: ${JSON.stringify(args)}`
        );
        const algorithmResponse = await algorithm.wasmFunction(
          controller.getAlgorithm(),
          args
        );
        startLoading("Applying Visualization");
        commitAlgorithmRun(
          algorithm,
          algorithmResponse,
          buildParamLabel(algorithm.inputs, args, (id) => {
            const node = nodesById.get(id);
            return node ? String(node._primaryKeyValue) : undefined;
          })
        );
        await renderDonePromise;
        finished?.(null);

        const igraphTiming =
          controller.getAlgorithm()?.getLastBenchmarkTiming?.() ??
          emptyBenchmarkTiming();
        const timing = {
          ...igraphTiming,
          T5_ui_e2e_ms: performance.now() - t5Start,
        };
        timing.primary_prepared_invoke_ms =
          computePrimaryPreparedInvokeMs(timing);

        if (isBenchmarkTimingEnabled()) {
          // Dense per-node arrays are summarised: stringifying them in full
          // cost ~90 ms and 14 MB at 500k nodes for a 2000-char preview.
          const outputPreview = JSON.stringify(
            "data" in algorithmResponse
              ? algorithmResponse.data
              : algorithmResponse,
            summarizeTypedArrays
          );
          console.log(
            `[Algorithm Output] ${algorithm.title}: ${outputPreview.slice(0, 2000)}`
          );
        }
        logBenchmarkTiming({
          operation: algorithm.title,
          timing,
          input: args,
          output:
            "data" in algorithmResponse
              ? algorithmResponse.data
              : algorithmResponse,
        });
      } catch (err) {
        const igraphTiming =
          controller.getAlgorithm()?.getLastBenchmarkTiming?.() ??
          emptyBenchmarkTiming();
        const timing = {
          ...igraphTiming,
          T5_ui_e2e_ms: performance.now() - t5Start,
        };
        logBenchmarkTiming({
          operation: algorithm.title,
          timing,
          input: algorithm.inputs.map((input) => inputResults[input.key].value),
        });
        toast.error(
          String(err) ?? "An unexpected error occurred. Please try again later."
        );
        finished?.(String(err));
      } finally {
        stopLoading();
        window.dispatchEvent(
          new CustomEvent(ALGORITHM_RUN_STATE_EVENT, {
            detail: { running: false, runId },
          })
        );
      }
    })();
  };

  // A plan step: run once every input is valid. If an input still needs
  // the user shortly after opening, hand over to them instead.
  const autoDecided = useRef(false);
  useEffect(() => {
    if (!prefill?.autoRun || autoDecided.current || !open) return;
    if (isReadyToSubmit) {
      autoDecided.current = true;
      handleSubmit();
      return;
    }
    const timer = setTimeout(() => {
      if (autoDecided.current) return;
      autoDecided.current = true;
      prefill.onNeedsInput?.();
    }, 400);
    return () => clearTimeout(timer);
    // handleSubmit reads the current inputs; it is not a trigger.
  }, [prefill, isReadyToSubmit, open]);

  const menuButton = (
    <SidebarMenuButton
      className={cn("p-0 hover:[&>span]:bg-neutral-low", className)}
      {...props}
    >
      {separator && <Separator className="ml-4 mr-2" orientation="vertical" />}
      <span className="flex items-center px-3 rounded-md h-full w-full truncate">
        {algorithm.title}
      </span>
    </SidebarMenuButton>
  );

  // Return just the button if we don't need inputs from users. A proposed
  // run still gets a dialog, so the user confirms before anything executes.
  if (algorithm.inputs.length <= 0 && !prefill) {
    return cloneElement(menuButton, {
      onClick: handleSubmit,
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {!prefill && <DialogTrigger asChild>{menuButton}</DialogTrigger>}
      {/* Title + Description */}
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{algorithm.title}</DialogTitle>
          <DialogDescription>{algorithm.description}</DialogDescription>
        </DialogHeader>
        {!!prefill?.reason && (
          <p className="rounded-md border border-border bg-neutral-low/40 px-3 py-2 text-sm text-typography-primary">
            <span className="text-typography-secondary">Why: </span>
            {prefill.reason}
          </p>
        )}
        {!!prefill?.warnings?.length && (
          <ul className="list-disc space-y-1 pl-5 text-sm text-warning">
            {prefill.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        )}
        {!!prefill?.notes?.length && (
          <ul className="list-disc space-y-1 pl-5 text-sm text-typography-secondary">
            {prefill.notes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        )}
        {/* Inputs */}
        <div className="space-y-3 mt-2">
          {inputs.map((input, index) => (
            <InputComponent
              key={index}
              input={input}
              value={inputResults[input.key]?.value}
              onChange={(value) =>
                setInputResults((prev) => ({
                  ...prev,
                  [input.key]: value,
                }))
              }
            />
          ))}
        </div>
        {/* Submit button */}
        <DialogFooter>
          <Button
            type="submit"
            onClick={handleSubmit}
            disabled={!isReadyToSubmit}
          >
            Submit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
