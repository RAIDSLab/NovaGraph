import {
  ArrowUp,
  Lightbulb,
  ListChecks,
  MessageSquarePlus,
  Paperclip,
  BookOpen,
  Settings2,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { reaction } from "mobx";
import { observer } from "mobx-react-lite";
import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";

import { isHandheld } from "../../../shared/device";

import { aiAssist } from "./ai-assist-store";
import {
  conversation,
  OUTDATED_NOTE,
  PLAN_MODE_AVAILABLE,
  resultLabel,
  type AskInput,
  type ResultRecord,
  type PlanExecutor,
  type StepRunResult,
  type Turn,
} from "./conversation-store";
import { AiAssistError } from "./frame-client";
import { WORKSPACE_CHANGED_REASON } from "./leave-guard";
import type { ResultSource } from "./result-card";
import {
  summarizeAlgorithmResult,
  summarizeQueryResult,
  type ResultSummary,
} from "./result-summary";
import { TurnCard, type TurnActions } from "./turn-card";
import AiMeter from "./ai-meter";
import HistoryButton from "./history-panel";
import ModelControls from "./model-picker";

import {
  SAMPLE_RUN_NOTE,
  toGraphAlgorithm,
} from "~/features/custom-algorithms/as-algorithm";
import type { CustomManifest } from "~/features/custom-algorithms/contract";
import type { CsrGraph } from "~/features/custom-algorithms/graph-input";
import { customAlgorithmPrefill } from "~/features/custom-algorithms/prefill";
import { sharedCustomRunner } from "~/features/custom-algorithms/runner";
import { Switch } from "~/components/form/switch";
import { Textarea } from "~/components/form/textarea";
import { Button } from "~/components/ui/button";
import ALL_ALGORITHMS, {
  type BaseGraphAlgorithm,
} from "~/features/visualizer/algorithms/implementations";
import InputDialog, {
  type InputDialogPrefill,
} from "~/features/visualizer/algorithms/input-dialog";
import { useStore } from "~/features/visualizer/hooks/use-store";
import type { DatabaseDrawerState } from "~/features/visualizer/store";
import {
  isAlgorithmVisualizationResult,
  isQueryVisualizationResult,
} from "~/features/visualizer/types";

const ALGORITHMS: BaseGraphAlgorithm[] = ALL_ALGORITHMS.flatMap(
  (group) => group.algorithms
);

const CUSTOM_ALGORITHMS = {
  compile: (manifest: CustomManifest, body: string, signal?: AbortSignal) =>
    sharedCustomRunner().compile(manifest, body, undefined, signal),
  run: (
    wasm: Uint8Array,
    manifest: CustomManifest,
    graph: CsrGraph,
    args: number[],
    signal?: AbortSignal,
    body?: string
  ) =>
    // The sample graph has six nodes: two seconds is plenty.
    sharedCustomRunner().run(
      { wasm, manifest, graph, args, seed: 1, ...(body ? { body } : {}) },
      2_000,
      signal
    ),
};

/** Built once per turn, so the dialog and the output drawer share one algorithm. */
const customAlgorithms = new WeakMap<object, BaseGraphAlgorithm>();

/**
 * Plan steps waiting on their dialog, by turn: how to report back when the
 * dialog runs the algorithm, needs the user, or is closed.
 */
const planSteps = new Map<
  string,
  { onWaiting: (note: string) => void; done: (result: StepRunResult) => void }
>();

const CLOSED_STEP =
  "You closed the dialog without running this step. Continue the plan to try again.";

/** Responses already captured, so a re-render or remount does not add them twice. */
const captured = new WeakSet<object>();

export const EXPLAIN_QUESTION =
  "Explain the current result and suggest what to look at next.";

/** Title of the result on screen, for the sharing indicator. */
function currentResultTitle(drawer: DatabaseDrawerState | undefined) {
  const response = drawer?.activeResponse;
  if (!response) return null;
  if (isAlgorithmVisualizationResult(response)) {
    return drawer.activeAlgorithm?.title ?? "Algorithm result";
  }
  return isQueryVisualizationResult(response) ? "Query result" : null;
}

/**
 * The result on screen as AI assist keeps it: kind and title now, its card
 * built later from the data captured here (the drawer moves on to the next
 * result), and only if something needs it.
 */
export function currentResultSource(
  drawer: DatabaseDrawerState | undefined
): ResultSource | null {
  const response = drawer?.activeResponse;
  if (!drawer || !response) return null;
  if (isAlgorithmVisualizationResult(response) && "data" in response) {
    const title = drawer.activeAlgorithm?.title ?? "Algorithm";
    const paramLabel = drawer.activeParamLabel;
    const data = (response as { data: unknown }).data;
    const custom = (data as { custom?: { verified?: unknown } } | null)?.custom;
    return {
      kind: "algorithm",
      title: paramLabel ? `${title} (${paramLabel})` : title,
      name: title,
      ...(custom?.verified === false ? { unverified: true as const } : {}),
      build: () => summarizeAlgorithmResult(title, paramLabel, data),
    };
  }
  if (isQueryVisualizationResult(response)) {
    const code = drawer.cypher;
    const queryData = response.queryData;
    return {
      kind: "query",
      title: code.trim().slice(0, 200) || "query",
      name: "Query",
      build: () => summarizeQueryResult(code, queryData),
    };
  }
  return null;
}

/** The result on screen as it would be sent to the model. */
export function summarizeCurrentResult(
  drawer: DatabaseDrawerState | undefined
): ResultSummary | null {
  const response = drawer?.activeResponse;
  if (!drawer || !response) return null;
  if (isAlgorithmVisualizationResult(response) && "data" in response) {
    return summarizeAlgorithmResult(
      drawer.activeAlgorithm?.title ?? "Algorithm",
      drawer.activeParamLabel,
      (response as { data: unknown }).data
    );
  }
  if (isQueryVisualizationResult(response)) {
    return summarizeQueryResult(drawer.cypher, response.queryData);
  }
  return null;
}

/**
 * A proposal's node values that are still in the graph. A proposal reopened
 * from a saved conversation may name nodes deleted since; those are left
 * for the user to choose again, with a note.
 */
function presentNodes(
  algorithm: BaseGraphAlgorithm,
  values: Record<string, unknown>,
  nodes: readonly { id: string }[]
): { values: Record<string, unknown>; notes: string[] } {
  const ids = new Set(nodes.map((node) => node.id));
  const kept: Record<string, unknown> = { ...values };
  const notes: string[] = [];
  for (const input of algorithm.inputs) {
    if (input.type !== "algorithm-select" || !(input.key in kept)) continue;
    const value = kept[input.key];
    const list = Array.isArray(value) ? value : [value];
    const present = list.filter((id) => ids.has(String(id)));
    if (present.length === list.length) continue;
    notes.push(
      `Some nodes chosen for ${input.displayName} are no longer in the graph; choose them again.`
    );
    if (Array.isArray(value) && present.length > 0) kept[input.key] = present;
    else delete kept[input.key];
  }
  return { values: kept, notes };
}

const EXAMPLES = {
  common: [
    "Which nodes are the most important?",
    "Find communities in this graph",
    "Shortest path between two nodes",
  ],
  persistent: ["How many nodes are there in each table?"],
};

/** Shown when the frame is unusable or no model has been chosen yet. */
const SetupState = observer(() => {
  if (aiAssist.problem === "version-mismatch") {
    return (
      <p className="text-sm text-typography-critical">
        AI assist is unavailable: this page and the AI settings page are from
        different releases. Reload the page; if this persists, the site is
        mid-deployment.
      </p>
    );
  }
  return (
    <div className="space-y-3 text-sm text-typography-secondary">
      <p>
        Describe an analysis in your own words. AI assist picks an algorithm or
        drafts a read-only query; nothing runs until you confirm.
      </p>
      <p>
        {isHandheld()
          ? "Use a cloud model such as Anthropic, OpenAI or DeepSeek. Your key stays in this browser."
          : "Use a cloud model, Ollama, or a CLI agent on this computer. Your key stays in this browser."}
      </p>
      <Button
        className="w-full gap-2"
        onClick={() => aiAssist.openSettings()}
        disabled={!aiAssist.client}
      >
        <Sparkles className="size-4" />
        Set up AI assist
      </Button>
    </div>
  );
});

/**
 * The AI tab of the left sidebar: a conversation of cards above a composer.
 * Every card stays until the conversation is cleared, so a proposal can be
 * reopened, and its reason, process and cost read, after the fact.
 */
const AiPanel = observer(({ active }: { active: boolean }) => {
  const store = useStore();
  const database = store.database.name;
  const turns = conversation.turns(database);
  // One question at a time, in any workspace (the AI frame runs one request
  // at a time). Stop only applies to a question asked here.
  const busy = conversation.isBusy();
  const busyHere = conversation.isBusyIn(database);
  const status = aiAssist.status;
  const listRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Keep the newest card in view as it grows.
  const last = turns.at(-1);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turns.length, last?.status, last?.stage]);

  useEffect(() => {
    if (active && status?.configured) inputRef.current?.focus();
  }, [active, status?.configured, conversation.focusRequest]);

  // Results remember the graph edit count they were computed on; a newer
  // count marks them outdated. Set before any result is captured below.
  useEffect(
    () =>
      conversation.setGraphRevisionSource(
        (name) => store.graphRevisionMap[name] ?? 0
      ),
    [store]
  );

  // Keep every result that appears on screen, summarised right away, so a
  // later question can still refer to it after another run replaces it.
  useEffect(
    () =>
      reaction(
        () => store.databaseDrawerStateMap[database]?.activeResponse,
        (response) => {
          // Nothing is kept for a model that is not set up.
          if (!response || captured.has(response) || !aiAssist.ready) return;
          captured.add(response);
          const drawer = store.databaseDrawerStateMap[database];
          const source = currentResultSource(drawer);
          if (!source) return;
          const algorithm = isAlgorithmVisualizationResult(response);
          conversation.captureResult(database, source, {
            algorithmId: algorithm ? drawer?.activeAlgorithm?.id : undefined,
            // An algorithm run records the graph it ran on; a query result
            // appears right after it ran, on the graph as it is now.
            graphRevision: algorithm ? drawer?.activeGraphRevision : undefined,
            query: isQueryVisualizationResult(response)
              ? drawer?.cypher
              : undefined,
          });
        },
        { fireImmediately: true }
      ),
    [database, store]
  );

  // Only this workspace's results can be asked about: let the others' data go.
  useEffect(() => conversation.releaseOtherWorkspaces(database), [database]);

  // Saved conversations: load this workspace's list for the history (each
  // page load starts a new conversation), and delete a workspace's when the
  // workspace is deleted.
  const persistent = store.database.persistent;
  useEffect(() => {
    void conversation.openWorkspace(database, persistent, ALGORITHMS);
  }, [database, persistent]);
  useEffect(() => {
    store.setDatabaseDeletedHandler(
      (name) => void conversation.forgetWorkspace(name)
    );
    return () => store.setDatabaseDeletedHandler(null);
  }, [store]);

  const askInput = (): AskInput => ({
    database,
    persistent: store.database.persistent,
    graph: store.database.graph,
    algorithms: ALGORITHMS,
    customAlgorithms: CUSTOM_ALGORITHMS,
    // The check runs against whatever workspace Kuzu has open: make sure
    // it is still the one this question is about.
    explain: async (query) => {
      const current = await store.controller.db.getCurrentDatabaseName();
      if (current !== database) {
        throw new AiAssistError("cancelled", WORKSPACE_CHANGED_REASON);
      }
      return store.controller.db.checkCliQuery(query);
    },
    currentResult: () => {
      const drawer = store.databaseDrawerStateMap[database];
      const summary = summarizeCurrentResult(drawer);
      // Only an algorithm run records the graph it ran on.
      const outdated =
        !!summary &&
        !!drawer?.activeResponse &&
        isAlgorithmVisualizationResult(drawer.activeResponse) &&
        drawer.activeGraphRevision !== (store.graphRevisionMap[database] ?? 0);
      return outdated ? { ...summary, outdated: true } : summary;
    },
    onOutcome: (turn) => {
      // A draft only goes into the editor of the workspace it was written for.
      if (store.database.name !== database) return;
      // A plan step's query / algorithm is run by the plan itself; still put
      // a custom algorithm in the Code tab so the user can read it.
      if (turn.outcome?.kind === "custom-algorithm") {
        store.applyAlgorithmDraft(
          turn.outcome.draft,
          turn.id,
          turn.outcome.reason
        );
        if (!turn.planStep) {
          toast.info(
            "Algorithm draft is in the Code tab. It has not been run."
          );
        }
        return;
      }
      if (turn.planStep) return;
      if (turn.outcome?.kind === "cypher") {
        store.applyCypherDraft(turn.outcome.query);
        toast.info("Query draft is in the Cypher tab. It has not been run.");
      }
    },
  });
  const ask = (question: string) => void conversation.ask(question, askInput());
  // Only what the user types follows the Plan toggle; buttons (explain,
  // options, a plan's own steps) ask ordinary questions.
  const send = (question: string) =>
    void conversation.ask(question, askInput(), {
      planMode: conversation.planMode,
    });

  // How an approved plan's steps are carried out: through the same dialog
  // and editor the user would use.
  const executor: PlanExecutor = {
    runProposal: (turn, auto, onWaiting) =>
      new Promise((done) => {
        planSteps.set(turn.id, { onWaiting, done });
        if (turn.outcome?.kind === "custom-algorithm") {
          store.applyAlgorithmDraft(
            turn.outcome.draft,
            turn.id,
            turn.outcome.reason
          );
        }
        conversation.setOpenProposal(database, turn.id, auto);
        if (!auto) {
          onWaiting(
            "Read the generated algorithm's code in the Code tab, then run it in the dialog."
          );
        }
      }),
    runQuery: async (query) => {
      const result = await store.requestCodeRun(query);
      return result.ok ? { ok: true } : { ok: false, message: result.message };
    },
  };

  const openId = conversation.openProposalOf(database);
  const open = turns.find((turn) => turn.id === openId);
  const proposal = open?.outcome?.kind === "algorithm" ? open.outcome : null;
  const custom =
    open?.outcome?.kind === "custom-algorithm" ? open.outcome : null;
  const graphNodes = store.database.graph.nodes;
  const graphEdgeTables = store.database.graph.edgeTables;
  const autoRun = conversation.openProposalRunsItself(database);
  const dialog = useMemo<{
    algorithm: BaseGraphAlgorithm;
    prefill: InputDialogPrefill;
  } | null>(() => {
    const onClose = () => conversation.setOpenProposal(database, null);
    // A plan step: report how the dialog ended.
    const step = open ? planSteps.get(open.id) : undefined;
    const finish = (result: StepRunResult) => {
      if (!open || planSteps.get(open.id) !== step) return;
      planSteps.delete(open.id);
      step?.done(result);
    };
    const planCallbacks: Partial<InputDialogPrefill> = step
      ? {
          autoRun,
          onNeedsInput: () =>
            step.onWaiting(
              "Some inputs need you: fill them in the dialog and run it."
            ),
          onFinished: (error) =>
            finish(error ? { ok: false, message: error } : { ok: true }),
          onCancel: () =>
            finish({ ok: false, closed: true, message: CLOSED_STEP }),
        }
      : {};
    if (proposal) {
      const { values, notes } = presentNodes(
        proposal.proposal.algorithm,
        proposal.proposal.values,
        graphNodes
      );
      return {
        algorithm: proposal.proposal.algorithm,
        prefill: {
          values,
          notes: [...proposal.proposal.notes, ...notes],
          // Turns saved before warnings existed have none.
          warnings: proposal.proposal.warnings ?? [],
          reason: proposal.reason,
          onClose,
          ...planCallbacks,
        },
      };
    }
    if (!custom || !open) return null;
    let algorithm = customAlgorithms.get(custom);
    if (!algorithm) {
      algorithm = toGraphAlgorithm(
        custom.draft,
        custom.wasm,
        sharedCustomRunner(),
        "ai"
      );
      customAlgorithms.set(custom, algorithm);
    }
    const { values, notes } = customAlgorithmPrefill(
      custom.draft.manifest,
      graphNodes,
      graphEdgeTables
    );
    const turnId = open.id;
    return {
      algorithm,
      prefill: {
        values,
        notes,
        warnings: [
          `Written by AI assist. ${SAMPLE_RUN_NOTE} Read the code in the Code tab before you rely on the result.`,
        ],
        reason: custom.reason || custom.draft.explanation,
        onClose,
        ...planCallbacks,
        // Keep how the run on the graph ended: a failure can be sent back
        // to be fixed.
        onFinished: (error) => {
          conversation.noteCustomRun(database, turnId, error);
          planCallbacks.onFinished?.(error);
        },
      },
    };
  }, [proposal, custom, graphNodes, graphEdgeTables, database, open, autoRun]);

  if (!status?.configured) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <SetupState />
      </div>
    );
  }

  const drawer = store.databaseDrawerStateMap[database];
  const resultTitle = currentResultTitle(drawer);
  const shared = aiAssist.resultsShared;
  // Read here so an edit re-renders the cards with their outdated marks.
  const graphRevision = store.graphRevisionMap[database] ?? 0;
  const isOutdated = (record: ResultRecord) =>
    record.graphRevision !== graphRevision;
  const onScreenRecord = conversation.onScreenResult(database);
  const onScreenOutdated = onScreenRecord
    ? isOutdated(onScreenRecord)
    : !!drawer?.activeResponse &&
      isAlgorithmVisualizationResult(drawer.activeResponse) &&
      drawer.activeGraphRevision !== graphRevision;

  const actions: Omit<TurnActions, "latest"> = {
    ask,
    openProposal: (turn: Turn) =>
      conversation.setOpenProposal(database, turn.id),
    applyQuery: (query) => {
      store.applyCypherDraft(query);
      toast.info("Query draft is in the Cypher tab. It has not been run.");
    },
    applyAlgorithm: (turn) => {
      if (turn.outcome?.kind !== "custom-algorithm") return;
      store.applyAlgorithmDraft(
        turn.outcome.draft,
        turn.id,
        turn.outcome.reason
      );
      toast.info("Algorithm draft is in the Code tab. It has not been run.");
    },
    appendToDraft: (text) => {
      conversation.appendToDraft(text);
      inputRef.current?.focus();
    },
    nodes: store.database.graph.nodes,
    busy,
    resultByIndex: (index) =>
      conversation.resultsOf(database).find((r) => r.index === index) ?? null,
    isOutdated,
    answerResultRequest: (turn, choice) =>
      conversation.answerResultRequest(database, turn.id, choice, askInput()),
    fixCustomAlgorithm: (turn) =>
      void conversation.fixCustomAlgorithm(turn.id, askInput()),
    walkThrough: (turn) =>
      void conversation.walkThrough(database, turn.id, askInput()),
    askAboutExplanation: (turn) => {
      conversation.chooseExplanation(database, turn.id);
      inputRef.current?.focus();
    },
    resultOf: (turn) =>
      conversation.resultsOf(database).find((r) => r.id === turn.resultId) ??
      null,
    sharing: shared,
    askAbout: (recordId) => {
      conversation.pinResult(database, recordId);
      inputRef.current?.focus();
    },
    explainResult: (recordId) => {
      conversation.pinResult(database, recordId);
      ask(EXPLAIN_QUESTION);
    },
    plan: {
      edit: (turn) => conversation.editPlan(database, turn.id),
      setSteps: (turn, steps) =>
        conversation.setPlanSteps(database, turn.id, steps),
      revise: (turn, feedback) =>
        void conversation.revisePlan(database, turn.id, feedback, askInput()),
      run: (turn) =>
        void conversation.runPlan(database, turn.id, askInput(), executor),
      stop: (turn) => conversation.stopPlan(database, turn.id),
      queries: store.database.persistent,
    },
  };

  const pinned = conversation.pinnedResult(database);
  const explanation = conversation.explanationFor(database);
  const earlierCount = conversation.earlierResults(database).length;

  const examples = store.database.persistent
    ? [...EXAMPLES.common, ...EXAMPLES.persistent]
    : EXAMPLES.common;

  const sharingHelp = shared
    ? status.local
      ? "Results stay on this computer."
      : "A summary of the result on screen (top entries, node names, numbers) is sent to the model."
    : "The model sees your question and the schema, not results.";
  const canSend = active && !!conversation.draft.trim();

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-guide="ai-assist">
      <div className="flex items-center gap-0.5">
        <div className="flex-1" />
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          title="New conversation"
          aria-label="New conversation"
          disabled={turns.length === 0 || busy}
          onClick={() => {
            conversation.clear(database);
            store.setActiveResponse(null);
          }}
        >
          <MessageSquarePlus className="size-4" />
        </Button>
        <HistoryButton
          database={database}
          persistent={persistent}
          onOpen={() => store.setActiveResponse(null)}
        />
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          title="AI assist settings"
          aria-label="AI assist settings"
          onClick={() => aiAssist.openSettings()}
        >
          <Settings2 className="size-4" />
        </Button>
      </div>

      <ol
        ref={listRef}
        className="-mr-2 min-h-0 flex-1 space-y-5 overflow-y-auto pr-2"
      >
        {turns.length === 0 && (
          <li className="space-y-3 pt-2 text-sm text-typography-secondary">
            <div className="flex items-center gap-2 text-typography-primary">
              <span className="flex size-7 items-center justify-center rounded-full bg-primary-low">
                <Sparkles className="size-4 text-primary" />
              </span>
              <p className="font-medium">Ask about this graph</p>
            </div>
            <div className="flex flex-col gap-1.5">
              {examples.map((example) => (
                <Button
                  key={example}
                  variant="outline"
                  size="sm"
                  className="h-auto justify-start py-1.5 text-left text-xs whitespace-normal"
                  onClick={() => {
                    conversation.setDraft(example);
                    inputRef.current?.focus();
                  }}
                >
                  {example}
                </Button>
              ))}
            </div>
            <p className="text-xs text-typography-tertiary">
              Your question, the last few turns and the graph&apos;s table and
              property names are sent to the model. With result sharing on, so
              is a summary of the result on screen. In a persistent workspace,
              the conversation is saved in this browser; delete it under
              History.
            </p>
          </li>
        )}
        {turns.map((turn, index) => (
          <TurnCard
            key={turn.id}
            turn={turn}
            actions={{ ...actions, latest: index === turns.length - 1 }}
          />
        ))}
      </ol>

      {busy && !busyHere && (
        <p className="text-xs text-typography-secondary" role="status">
          AI assist is busy in workspace &quot;
          {conversation.busyWith?.database}&quot;. You can ask here when it is
          done.
        </p>
      )}

      {/* Composer: what will be sent above, the question, then sharing and send. */}
      <div className="rounded-xl border border-border bg-surface/40 transition-colors focus-within:border-border-active">
        {explanation && (
          <div className="flex items-center gap-1 border-b border-border py-1 pr-1 pl-2.5">
            <BookOpen className="size-3 shrink-0 text-typography-tertiary" />
            <span
              className="min-w-0 flex-1 truncate text-xs text-typography-secondary"
              title={`Sent with your next question so you can follow up on it: ${explanation.label}`}
            >
              {explanation.label}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="size-6 shrink-0"
              title="Do not send this explanation with the next question"
              aria-label="Do not send the explanation"
              onClick={() => conversation.chooseExplanation(database, null)}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        )}
        {shared && (pinned || resultTitle) && (
          <div className="flex items-center gap-1 border-b border-border py-1 pr-1 pl-2.5">
            <Paperclip className="size-3 shrink-0 text-typography-tertiary" />
            {pinned ? (
              <>
                <span
                  className="min-w-0 flex-1 truncate text-xs text-typography-primary"
                  title={
                    isOutdated(pinned)
                      ? `${resultLabel(pinned)}: ${OUTDATED_NOTE}`
                      : resultLabel(pinned)
                  }
                >
                  Asking about {resultLabel(pinned)}
                  {isOutdated(pinned) ? " (outdated)" : ""}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6 shrink-0"
                  title="Stop asking about this result; use the one on screen"
                  aria-label="Use the current result instead"
                  onClick={() => conversation.pinResult(database, null)}
                >
                  <X className="size-3.5" />
                </Button>
              </>
            ) : (
              <>
                <span
                  className="min-w-0 flex-1 truncate text-xs text-typography-secondary"
                  title={
                    onScreenOutdated
                      ? `Sent with your question: ${resultTitle}, ${OUTDATED_NOTE}`
                      : `Sent with your question: ${resultTitle}`
                  }
                >
                  {resultTitle}
                  {onScreenOutdated ? " (outdated)" : ""}
                  {earlierCount > 0 ? ` + ${earlierCount} earlier` : ""}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 shrink-0 gap-1 px-2 text-xs"
                  title="Ask the model to explain the result on screen"
                  disabled={busy || !active}
                  onClick={() => ask(EXPLAIN_QUESTION)}
                >
                  <Lightbulb className="size-3.5" />
                  Explain
                </Button>
              </>
            )}
          </div>
        )}
        <Textarea
          ref={inputRef}
          id="ai-assist-question"
          value={conversation.draft}
          onChange={(event) => conversation.setDraft(event.target.value)}
          onKeyDown={(event) => {
            // Enter confirms a candidate in Chinese and Japanese input
            // methods; only a plain Enter outside composition sends.
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (!busy) send(conversation.draft);
            }
          }}
          placeholder={
            conversation.planMode
              ? "Describe what to find out; AI assist plans the steps…"
              : turns.length > 0
                ? "Reply or ask something new…"
                : "Describe an analysis…"
          }
          aria-label="Ask AI assist"
          className="max-h-40 min-h-14 resize-none border-0 bg-transparent px-3 pt-2.5 pb-1 shadow-none focus-visible:ring-0"
          disabled={!active}
        />
        <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
          <label
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs text-typography-secondary"
            title={sharingHelp}
          >
            <Switch
              checked={shared}
              onCheckedChange={(checked) => aiAssist.setResultsShared(checked)}
              aria-label="Share results with the model"
              aria-describedby="ai-assist-sharing-help"
            />
            <span className="truncate">Share results</span>
            <span id="ai-assist-sharing-help" className="sr-only">
              {sharingHelp}
            </span>
          </label>
          {PLAN_MODE_AVAILABLE && (
            <label
              className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-typography-secondary"
              title="Plan mode: AI assist proposes the steps first. After you approve them, built-in algorithms and checked read-only queries run by themselves, and the model sees the results of the plan's steps."
            >
              <Switch
                checked={conversation.planMode}
                onCheckedChange={(checked) => conversation.setPlanMode(checked)}
                aria-label="Plan mode"
              />
              <ListChecks className="size-3.5" />
              <span>Plan</span>
            </label>
          )}
          {busyHere ? (
            <Button
              variant="outline"
              size="icon"
              className="size-8 shrink-0 rounded-full"
              title="Stop"
              aria-label="Stop"
              onClick={() => conversation.cancel(database)}
            >
              <Square className="size-3.5 fill-current" />
            </Button>
          ) : (
            <Button
              size="icon"
              className="size-8 shrink-0 rounded-full"
              title="Send (Enter) · New line (Shift+Enter)"
              aria-label="Send"
              disabled={!canSend || busy}
              onClick={() => send(conversation.draft)}
            >
              <ArrowUp className="size-4" />
            </Button>
          )}
        </div>
      </div>

      {/* Under the composer, as in a chat app: model, effort, context, usage. */}
      <div className="-mt-2 flex items-center justify-between gap-2 px-0.5">
        <ModelControls status={status} disabled={busy} />
        <AiMeter status={status} turns={turns} />
      </div>

      {dialog && open && (
        <InputDialog
          key={open.id}
          controller={store.controller}
          algorithm={dialog.algorithm}
          nodes={store.database.graph.nodes}
          setActiveAlgorithm={store.setActiveAlgorithm}
          setActiveResponse={() => undefined}
          prefill={dialog.prefill}
        />
      )}
    </div>
  );
});

export default AiPanel;
