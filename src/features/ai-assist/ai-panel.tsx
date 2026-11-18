import {
  ArrowUp,
  Lightbulb,
  MessageSquarePlus,
  Paperclip,
  Settings2,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { reaction } from "mobx";
import { observer } from "mobx-react-lite";
import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";

import { aiAssist } from "./ai-assist-store";
import { conversation, resultLabel, type Turn } from "./conversation-store";
import {
  summarizeAlgorithmResult,
  summarizeQueryResult,
  type ResultSummary,
} from "./result-summary";
import { TurnCard, type TurnActions } from "./turn-card";
import UsageButton from "./usage-panel";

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
    return summarizeQueryResult(drawer.code, response.queryData);
  }
  return null;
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
        Describe an analysis in your own words. AI assist picks an algorithm and
        fills in its dialog, or drafts a read-only query. Nothing runs until you
        confirm it.
      </p>
      <p>
        You choose the model: Anthropic, OpenAI, Ollama on this computer, or
        another OpenAI-compatible endpoint. Your key stays in this browser.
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
  const busy = conversation.isBusy(database);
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

  // Keep every result that appears on screen, summarised right away, so a
  // later question can still refer to it after another run replaces it.
  useEffect(
    () =>
      reaction(
        () => store.databaseDrawerStateMap[database]?.activeResponse,
        (response) => {
          if (!response || captured.has(response)) return;
          captured.add(response);
          const drawer = store.databaseDrawerStateMap[database];
          const summary = summarizeCurrentResult(drawer);
          if (!summary) return;
          conversation.captureResult(database, summary, {
            algorithmId: isAlgorithmVisualizationResult(response)
              ? drawer?.activeAlgorithm?.id
              : undefined,
            query: isQueryVisualizationResult(response)
              ? drawer?.code
              : undefined,
          });
        },
        { fireImmediately: true }
      ),
    [database, store]
  );

  const ask = (question: string) =>
    void conversation.ask(question, {
      database,
      persistent: store.database.persistent,
      graph: store.database.graph,
      algorithms: ALGORITHMS,
      explain: (query) => store.controller.db.explainCliQuery(query),
      currentResult: () =>
        summarizeCurrentResult(store.databaseDrawerStateMap[database]),
      onOutcome: (turn) => {
        if (turn.outcome?.kind === "cypher") {
          store.applyCodeDraft(turn.outcome.query);
          toast.info("Query draft is in the editor. It has not been run.");
        }
      },
    });

  const open = turns.find((turn) => turn.id === conversation.openProposalId);
  const proposal = open?.outcome?.kind === "algorithm" ? open.outcome : null;
  const prefill = useMemo<InputDialogPrefill | null>(
    () =>
      proposal
        ? {
            values: proposal.proposal.values,
            notes: proposal.proposal.notes,
            // Turns saved before warnings existed have none.
            warnings: proposal.proposal.warnings ?? [],
            reason: proposal.reason,
            onClose: () => conversation.openProposal(null),
          }
        : null,
    [proposal]
  );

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

  const actions: Omit<TurnActions, "latest"> = {
    ask,
    openProposal: (turn: Turn) => conversation.openProposal(turn.id),
    applyQuery: (query) => {
      store.applyCodeDraft(query);
      toast.info("Query draft is in the editor. It has not been run.");
    },
    appendToDraft: (text) => {
      conversation.appendToDraft(text);
      inputRef.current?.focus();
    },
    nodes: store.database.graph.nodes,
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
  };

  const pinned = conversation.pinnedResult(database);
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
        <p
          className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-typography-secondary"
          title={status.model ?? ""}
        >
          <span
            className="size-1.5 shrink-0 rounded-full bg-positive"
            aria-hidden
          />
          <span className="truncate">{status.model}</span>
          {status.local && (
            <span className="shrink-0 rounded bg-neutral-low px-1 py-0.5 text-typography-tertiary">
              local
            </span>
          )}
        </p>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          title="New conversation"
          aria-label="New conversation"
          disabled={turns.length === 0 || busy}
          onClick={() => conversation.clear(database)}
        >
          <MessageSquarePlus className="size-4" />
        </Button>
        <UsageButton />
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
              is a summary of the result on screen.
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

      {/* Composer: what will be sent above, the question, then sharing and send. */}
      <div className="rounded-xl border border-border bg-surface/40 transition-colors focus-within:border-border-active">
        {shared && (pinned || resultTitle) && (
          <div className="flex items-center gap-1 border-b border-border py-1 pr-1 pl-2.5">
            <Paperclip className="size-3 shrink-0 text-typography-tertiary" />
            {pinned ? (
              <>
                <span
                  className="min-w-0 flex-1 truncate text-xs text-typography-primary"
                  title={resultLabel(pinned)}
                >
                  Asking about {resultLabel(pinned)}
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
                  title={`Sent with your question: ${resultTitle}`}
                >
                  {resultTitle}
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
              if (!busy) ask(conversation.draft);
            }
          }}
          placeholder={
            turns.length > 0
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
          {busy ? (
            <Button
              variant="outline"
              size="icon"
              className="size-8 shrink-0 rounded-full"
              title="Stop"
              aria-label="Stop"
              onClick={() => conversation.cancel()}
            >
              <Square className="size-3.5 fill-current" />
            </Button>
          ) : (
            <Button
              size="icon"
              className="size-8 shrink-0 rounded-full"
              title="Send (Enter) · New line (Shift+Enter)"
              aria-label="Send"
              disabled={!canSend}
              onClick={() => ask(conversation.draft)}
            >
              <ArrowUp className="size-4" />
            </Button>
          )}
        </div>
      </div>

      {proposal && prefill && open && (
        <InputDialog
          key={open.id}
          controller={store.controller}
          algorithm={proposal.proposal.algorithm}
          nodes={store.database.graph.nodes}
          setActiveAlgorithm={store.setActiveAlgorithm}
          setActiveResponse={() => undefined}
          prefill={prefill}
        />
      )}
    </div>
  );
});

export default AiPanel;
