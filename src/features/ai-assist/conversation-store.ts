import { makeAutoObservable, observable, runInAction } from "mobx";

import type { AiStatus } from "../../../shared/ai-protocol";
import { customAlgorithmId } from "../custom-algorithms/as-algorithm";

import { aiAssist, customAlgorithmsAllowed, styleFor } from "./ai-assist-store";
import {
  newTrace,
  runAssist,
  type AvailableResult,
  describeOutcome,
  summarizeOutcome,
  type AssistContext,
  type AssistOutcome,
  type AssistStage,
  type AssistTrace,
  type ChatFn,
  type CustomRepair,
  type ExplainFn,
} from "./assistant";
import {
  findNodeMentions,
  nextFocus,
  shareableFocus,
  toFocus,
  type FocusEntry,
} from "./focus";
import {
  answerReserve,
  DEFAULT_CHARS_PER_TOKEN,
  fitHistory,
  measuredCharsPerToken,
  requestChars,
} from "./context-window";
import { AiAssistError } from "./frame-client";
import {
  conversationSection,
  PROMPT_FORMAT_VERSION,
  type HistoryTurn,
} from "./prompt-format";
import {
  defaultHistoryBackend,
  MAX_CONVERSATIONS,
  MAX_TURNS,
  metaOf,
  restoreTurn,
  PAGE_SESSION,
  storeResult,
  storeTurn,
  type ConversationMeta,
  type HistoryBackend,
  type StoredConversation,
} from "./history-store";
import {
  lazyCard,
  readyCard,
  unavailableCard,
  type LazyCard,
  type ResultSource,
} from "./result-card";
import type { ResultSummary } from "./result-summary";
import type { PlanStep, PlanStepKind } from "./tools/plan-tool";
import { RULES, RULES_VERSION } from "./rules";
import { buildUsageEntry, type UsageEntry } from "./usage-log";
import {
  buildWalkthroughRequest,
  isWalkable,
  explanationText,
  readWalkthrough,
  walkthroughChoiceFacts,
  walkthroughLabels,
  WALKTHROUGH_TOOL_NAME,
  type WalkableOutcome,
  type WalkthroughState,
} from "./walkthrough";

import ALL_ALGORITHMS, {
  type BaseGraphAlgorithm,
} from "~/features/visualizer/algorithms/implementations";

/** An algorithm's sidebar group ("Centrality", …), by id. */
const algorithmFamily = (id: string) =>
  ALL_ALGORITHMS.find((group) => group.algorithms.some((a) => a.id === id))
    ?.label ?? null;

export type Turn = {
  id: string;
  question: string;
  status: "running" | "done" | "error" | "cancelled";
  stage: AssistStage | null;
  outcome: AssistOutcome<BaseGraphAlgorithm> | null;
  error: { code: string; message: string } | null;
  trace: AssistTrace;
  usage: UsageEntry | null;
  /** The result sent along with this question, if any (title and size only). */
  sharedResult: { title: string; chars: number; shortened: boolean } | null;
  /** What else went with the question, for the card. */
  context: {
    focus: string[];
    earlierResults: string[];
    pinned: boolean;
    /** The explanation it followed up on, if any. */
    explanation?: string;
  };
  /** The result produced by running this turn's proposal, once it has run. */
  resultId: string | null;
  /**
   * Result data went with this question (a shared result, earlier results,
   * focus nodes taken from results, or a one-time grant). With sharing off,
   * such a turn's history line and the nodes it named are withheld, since
   * they may repeat what the model read in a result.
   */
  sawResults: boolean;
  /** For a `request_result` turn: what the user answered, once they have. */
  resultRequest?: "sent-once" | "shared" | "declined";
  /** A plan the user is editing or has approved (plan mode). */
  planRun?: PlanRun;
  /** This turn carries out a step of an approved plan. */
  planStep?: { planTurnId: string; index: number; total: number };
  /** A custom algorithm's last run on the graph failed with this error. */
  runError?: string;
  /** "How was this written?": a walkthrough of this turn's draft. */
  walkthrough?: WalkthroughState;
};

/** One step of an approved plan, as it is carried out. */
export type PlanStepRun = {
  request: string;
  kind: PlanStepKind;
  status: "pending" | "running" | "waiting" | "done" | "failed";
  /** The turn that carried the step out. */
  turnId?: string;
  /** The result the step produced, shared with the steps after it. */
  resultId?: string;
  note?: string;
};

/**
 * A plan in plan mode: edited, then approved and carried out step by step.
 * Built-in algorithms and checked read-only queries run by themselves; a
 * generated algorithm, missing inputs or a reply from the model wait for
 * the user. The model sees the results of the plan's own steps.
 */
export type PlanRun = {
  status: "editing" | "running" | "waiting" | "done" | "failed" | "stopped";
  steps: PlanStepRun[];
  note?: string;
};

/** How the app carries out a step's proposal (it owns the dialog and editor). */
export type PlanExecutor = {
  /**
   * Run the turn's algorithm proposal. `auto`: run it as soon as every input
   * is filled; otherwise (or while inputs are missing) the dialog waits for
   * the user. Resolves once it has run, failed, or the dialog was closed.
   */
  runProposal: (
    turn: Turn,
    auto: boolean,
    onWaiting: (note: string) => void
  ) => Promise<StepRunResult>;
  /** Run a checked query as the editor's Run button does. */
  runQuery: (query: string) => Promise<StepRunResult>;
};

export type StepRunResult =
  | { ok: true }
  | { ok: false; closed?: boolean; message: string };

export const STOPPED_BY_USER = "You stopped the plan.";

/** The user's answer when the model asks to see a result. */
export type ResultRequestChoice = "send-once" | "share" | "decline";

/** A history line that says what kind of thing was done, and nothing else. */
function withheldSummary(outcome: AssistOutcome<BaseGraphAlgorithm>): string {
  const what: Record<AssistOutcome["kind"], string> = {
    algorithm: `proposed ${outcome.kind === "algorithm" ? outcome.proposal.algorithm.id : "an algorithm"}`,
    cypher: "drafted a query",
    message: "replied",
    explanation: "explained a result",
    plan: "proposed a plan",
    "custom-algorithm": "wrote a custom algorithm",
    "result-request": "asked to see a result",
    error: "failed",
  };
  return `${what[outcome.kind]} (details withheld: result sharing is now off)`;
}

/**
 * A result that appeared on screen during the conversation, kept so it can
 * be referred to after another one replaces it on screen. What it is (kind,
 * title) is kept at once; its card for the model is built only when needed
 * (see `LazyCard`). Local only: sent to a model only under the sharing rules.
 */
export type ResultRecord = {
  id: string;
  kind: ResultSource["kind"];
  title: string;
  name: string;
  unverified?: true;
  card: LazyCard;
  /** The turn whose proposal produced it, if any. */
  turnId: string | null;
  /** 1-based position among this conversation's results, for labels. */
  index: number;
  /**
   * The workspace's graph edit count when the result was computed; null
   * when unknown (restored from an earlier page load). A different count
   * now means the graph was edited since: the result is outdated.
   */
  graphRevision: number | null;
};

/** How many results are kept per conversation. */
export const MAX_RESULTS = 5;
/**
 * How many of them keep their data (the newest): enough to build a card and
 * to answer `read_result`. Older ones keep a card only if one was built.
 */
export const READABLE_RESULTS = 2;
/** How many earlier results are sent, newest first. */
export const EARLIER_RESULTS_SENT = 3;
/** Length of an earlier result's brief: its heading, statistics and top entries. */
export const EARLIER_BRIEF_CHARS = 700;

export const resultLabel = (record: ResultRecord) =>
  `Result ${record.index}: ${record.title}`;

/** Said wherever an outdated result is shown or sent. */
export const OUTDATED_NOTE =
  "computed before the graph was last edited, so it may not match the graph now";

const brief = (summary: ResultSummary) =>
  summary.text.length > EARLIER_BRIEF_CHARS
    ? `${summary.text.slice(0, EARLIER_BRIEF_CHARS)}…`
    : summary.text;

export type AskInput = {
  database: string;
  persistent: boolean;
  graph: AssistContext["graph"];
  algorithms: readonly BaseGraphAlgorithm[];
  explain: ExplainFn;
  /** Compile and test-run for generated algorithms; offered only when the setting allows. */
  customAlgorithms?: AssistContext["customAlgorithms"];
  /**
   * Builds the summary of the result currently shown. Called only when the
   * user allows sharing, so nothing is summarised otherwise. Marked
   * `outdated` when the graph was edited after it was computed.
   */
  currentResult: () => ResultSummary | null;
  /** Called once with a finished outcome, to apply it (open a dialog, fill the editor). */
  onOutcome: (turn: Turn) => void;
};

/** A plan's steps, ready to edit and approve. */
const editingRun = (steps: readonly PlanStep[]): PlanRun => ({
  status: "editing",
  steps: steps.map((step) => ({
    request: step.request,
    kind: step.kind,
    status: "pending" as const,
  })),
});

const copyTrace = (trace: AssistTrace): AssistTrace => ({
  calls: [...trace.calls],
  violations: [...trace.violations],
  repairs: trace.repairs,
  explains: [...trace.explains],
  steps: [...trace.steps],
  reasoning: [...trace.reasoning],
  readChars: trace.readChars,
  ...(trace.context ? { context: trace.context } : {}),
});

/** Errors where the useful next step is the settings page, not a retry. */
export const SETTINGS_ERRORS = new Set(["auth", "not-configured"]);

/**
 * The AI tab's conversation, one per workspace (a proposal refers to that
 * workspace's nodes). It lives in memory only: questions are the user's
 * words and are never persisted. Turns are replaced, never mutated, and
 * stored by reference, because outcomes hold algorithm definitions that must
 * not become observable proxies.
 */
/** Plan mode is switched off for now: the composer hides its toggle. */
export const PLAN_MODE_AVAILABLE = false;

class ConversationStore {
  byDatabase: Record<string, readonly Turn[]> = {};
  /** Text in the composer, so options and the node picker can add to it. */
  draft = "";
  /** Turn whose algorithm dialog is open, with its workspace. */
  openProposal: { database: string; id: string; auto?: boolean } | null = null;
  results: Record<string, readonly ResultRecord[]> = {};
  focus: Record<string, readonly FocusEntry[]> = {};
  /** The record of the result currently on screen, per workspace. */
  onScreen: Record<string, string> = {};
  /**
   * Which explanation goes with the next question: a turn the user chose
   * ("Ask about this"), or none (the user removed it). Absent: the active
   * one, if any (see `explanationFor`).
   */
  explanationChoice: { database: string; turnId: string | null } | null = null;
  /** A result the user chose to ask about next, instead of the one on screen. */
  pinned: { database: string; id: string } | null = null;
  sidebarTab: "algorithms" | "ai" = "algorithms";
  /** The composer's Plan toggle: answers are plans to approve. */
  planMode = false;
  /**
   * One controller per running turn. The AI frame runs one request at a
   * time, so there is at most one; keyed by turn so cancelling or clearing
   * one workspace can never stop another's request.
   */
  private aborts = new Map<string, AbortController>();
  /** Why a turn was cancelled when it was not the user's Stop button. */
  private cancelReasons = new Map<string, string>();

  /** The conversation each workspace shows, by id. */
  conversationIds: Record<string, string> = {};
  /** When each workspace's current conversation started. */
  private startedAt: Record<string, string> = {};
  /** Saved conversations per workspace, newest first. */
  savedLists: Record<string, readonly ConversationMeta[]> = {};
  /** Workspaces whose conversations are saved (persistent ones). */
  private saved = new Set<string>();
  /** Workspaces whose saved history has been loaded this session. */
  private loaded = new Set<string>();
  private backend: HistoryBackend = defaultHistoryBackend();
  private algorithms: readonly BaseGraphAlgorithm[] = [];
  private saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /**
   * Each workspace's graph edit count (the visualizer's graph revision).
   * Set by the AI panel; observable there, so outdated marks follow edits.
   */
  private graphRevisionOf: (database: string) => number = () => 0;

  constructor() {
    makeAutoObservable<
      this,
      | "aborts"
      | "cancelReasons"
      | "startedAt"
      | "saved"
      | "loaded"
      | "backend"
      | "algorithms"
      | "saveTimers"
      | "graphRevisionOf"
    >(this, {
      byDatabase: observable.ref,
      results: observable.ref,
      focus: observable.ref,
      savedLists: observable.ref,
      aborts: false,
      cancelReasons: false,
      startedAt: false,
      saved: false,
      loaded: false,
      backend: false,
      algorithms: false,
      saveTimers: false,
      graphRevisionOf: false,
    });
  }

  /** Where the current graph edit count of a workspace comes from. */
  setGraphRevisionSource(source: (database: string) => number) {
    this.graphRevisionOf = source;
  }

  /** The workspace's current graph edit count. */
  graphRevision(database: string): number {
    return this.graphRevisionOf(database);
  }

  /**
   * True when the graph was edited after this result was computed (or it is
   * not known when it was): it describes the graph as it was, not as it is.
   */
  isOutdated(database: string, record: ResultRecord): boolean {
    return (
      record.graphRevision === null ||
      record.graphRevision !== this.graphRevisionOf(database)
    );
  }

  // ---- saved conversations ----

  /** Saved conversations of `database`, newest first. */
  savedConversations(database: string): readonly ConversationMeta[] {
    return this.savedLists[database] ?? [];
  }

  /** Replace where conversations are saved (tests). */
  useHistoryBackend(backend: HistoryBackend) {
    this.backend = backend;
    this.loaded.clear();
    this.savedLists = {};
  }

  /** The id of the conversation `database` shows, created on first use. */
  conversationId(database: string): string {
    let id = this.conversationIds[database];
    if (!id) {
      id = crypto.randomUUID();
      this.conversationIds = { ...this.conversationIds, [database]: id };
      this.startedAt[database] = new Date().toISOString();
    }
    return id;
  }

  /**
   * Called when a workspace is shown in the AI panel. Persistent workspaces
   * save their conversations; the first time one is shown in a session its
   * saved list is loaded for the history panel. Each page load (a new
   * window, a reload) starts a new conversation, like the graph session;
   * earlier ones are reopened from the history.
   */
  async openWorkspace(
    database: string,
    persistent: boolean,
    algorithms: readonly BaseGraphAlgorithm[]
  ) {
    this.algorithms = algorithms;
    if (!persistent) {
      this.saved.delete(database);
      return;
    }
    this.saved.add(database);
    if (this.loaded.has(database)) return;
    this.loaded.add(database);
    await this.listSaved(database);
  }

  private async listSaved(database: string) {
    let list: ConversationMeta[] = [];
    try {
      list = await this.backend.list(database);
    } catch {
      // Unreadable storage: the conversation still works for this session.
    }
    runInAction(() => {
      this.savedLists = { ...this.savedLists, [database]: list };
    });
    return list;
  }

  /** Save the workspace's current conversation soon (changes come in bursts). */
  private scheduleSave(database: string) {
    if (!this.saved.has(database)) return;
    clearTimeout(this.saveTimers.get(database));
    this.saveTimers.set(
      database,
      setTimeout(() => void this.saveNow(database), 300)
    );
  }

  /** Write every pending save now. */
  async flushSaves() {
    const pending = [...this.saveTimers.keys()];
    await Promise.all(pending.map((database) => this.saveNow(database)));
  }

  private async saveNow(database: string) {
    clearTimeout(this.saveTimers.get(database));
    this.saveTimers.delete(database);
    const turns = this.turns(database);
    if (!this.saved.has(database) || turns.length === 0) return;
    const id = this.conversationId(database);
    const conversation: StoredConversation = {
      id,
      workspace: database,
      title: turns[0].question.slice(0, 120),
      createdAt: this.startedAt[database] ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      turns: turns.slice(-MAX_TURNS).map(storeTurn),
      results: this.resultsOf(database).map(storeResult),
      focus: [...this.focusOf(database)],
    };
    try {
      await this.backend.put(conversation);
      const list = [
        metaOf(conversation),
        ...(this.savedLists[database] ?? []).filter((c) => c.id !== id),
      ];
      for (const old of list.slice(MAX_CONVERSATIONS)) {
        await this.backend.delete(old.id);
      }
      runInAction(() => {
        this.savedLists = {
          ...this.savedLists,
          [database]: list.slice(0, MAX_CONVERSATIONS),
        };
      });
    } catch {
      // Storage full or blocked: the conversation stays in memory.
    }
  }

  /** Show a saved conversation in its workspace, ready to continue. */
  async openConversation(database: string, id: string) {
    if (this.isBusyIn(database)) return;
    await this.saveNow(database);
    let stored: StoredConversation | null = null;
    try {
      stored = await this.backend.get(id);
    } catch {
      stored = null;
    }
    if (!stored) return;
    const restored = stored;
    runInAction(() => {
      this.byDatabase = {
        ...this.byDatabase,
        [database]: restored.turns.map((t) => restoreTurn(t, this.algorithms)),
      };
      this.results = {
        ...this.results,
        [database]: restored.results.map((r) => ({
          id: r.id,
          kind: r.kind,
          title: r.title,
          name: r.name,
          ...(r.unverified ? { unverified: true as const } : {}),
          card: r.card ? readyCard(r.card) : unavailableCard(),
          turnId: r.turnId,
          index: r.index,
          // Edit counts restart with each page load.
          graphRevision:
            r.graph?.session === PAGE_SESSION ? r.graph.revision : null,
        })),
      };
      this.focus = { ...this.focus, [database]: restored.focus };
      this.conversationIds = {
        ...this.conversationIds,
        [database]: restored.id,
      };
      this.startedAt[database] = restored.createdAt;
      const onScreen = { ...this.onScreen };
      delete onScreen[database];
      this.onScreen = onScreen;
      if (this.pinned?.database === database) this.pinned = null;
      if (this.openProposal?.database === database) this.openProposal = null;
    });
  }

  /** Delete one saved conversation; if it is open, start a new one. */
  async deleteConversation(database: string, id: string) {
    try {
      await this.backend.delete(id);
    } catch {
      // Nothing more to do: it stays listed until storage works again.
      return;
    }
    runInAction(() => {
      this.savedLists = {
        ...this.savedLists,
        [database]: (this.savedLists[database] ?? []).filter(
          (c) => c.id !== id
        ),
      };
    });
    if (this.conversationIds[database] === id) this.reset(database);
  }

  /** Delete every saved conversation, in every workspace. */
  async clearAllHistory() {
    for (const timer of this.saveTimers.values()) clearTimeout(timer);
    this.saveTimers.clear();
    try {
      await this.backend.clear();
    } catch {
      return;
    }
    runInAction(() => {
      this.savedLists = {};
      for (const database of Object.keys(this.byDatabase)) {
        if (!this.isBusyIn(database)) this.reset(database);
      }
    });
  }

  /** The workspace was deleted: so are its conversations. */
  async forgetWorkspace(database: string) {
    clearTimeout(this.saveTimers.get(database));
    this.saveTimers.delete(database);
    this.saved.delete(database);
    this.loaded.delete(database);
    this.reset(database);
    try {
      await this.backend.deleteWorkspace(database);
    } catch {
      // Left in storage; it is not shown for a workspace that no longer exists.
    }
    runInAction(() => {
      const lists = { ...this.savedLists };
      delete lists[database];
      this.savedLists = lists;
    });
  }

  turns(database: string): readonly Turn[] {
    return this.byDatabase[database] ?? [];
  }

  /**
   * The running turn, in any workspace. The AI frame takes one request at a
   * time, so a second question waits until this one ends.
   */
  get running(): { database: string; turn: Turn } | null {
    for (const [database, turns] of Object.entries(this.byDatabase)) {
      const turn = turns.find(
        (t) => t.status === "running" || t.walkthrough?.status === "running"
      );
      if (turn) return { database, turn };
    }
    return null;
  }

  /** The plan being carried out (not one waiting for the user), if any. */
  get activePlan(): { database: string; turn: Turn } | null {
    for (const [database, turns] of Object.entries(this.byDatabase)) {
      const turn = turns.find((t) => t.planRun?.status === "running");
      if (turn) return { database, turn };
    }
    return null;
  }

  /** A question being answered or a plan being carried out, anywhere. */
  get busyWith(): { database: string; question: string } | null {
    const running = this.running ?? this.activePlan;
    return running
      ? { database: running.database, question: running.turn.question }
      : null;
  }

  /** True while any workspace has a question being answered or a plan running. */
  isBusy() {
    return this.busyWith !== null;
  }

  /** True while this workspace has a question being answered or a plan running. */
  isBusyIn(database: string) {
    return this.busyWith?.database === database;
  }

  /**
   * Earlier finished turns, as the model sees them in the earlier turns. With
   * sharing off, a turn that saw result data keeps only what kind of thing
   * it did: its query, parameters, plan or reply may repeat names and
   * numbers from a result, and turning sharing off must stop result data
   * from reaching the model by any route, history included. The user's own
   * words are always sent.
   */
  history(
    database: string,
    resultsShared: boolean,
    /** Only the turns before this one. */
    beforeId?: string
  ): HistoryTurn[] {
    const turns = this.turns(database);
    const end = beforeId ? turns.findIndex((t) => t.id === beforeId) : -1;
    return (end >= 0 ? turns.slice(0, end) : turns)
      .filter((turn) => turn.status === "done" && turn.outcome)
      .map((turn) => {
        const outcome = turn.outcome!;
        if (
          !resultsShared &&
          (turn.sawResults || outcome.kind === "explanation")
        ) {
          return { question: turn.question, summary: withheldSummary(outcome) };
        }
        return {
          question: turn.question,
          summary: summarizeOutcome(outcome),
          detail: [describeOutcome(outcome), ...this.afterwards(database, turn)]
            .filter(Boolean)
            .join("\n"),
        };
      });
  }

  /**
   * What happened to a turn's answer after it was given, for its full form
   * in the earlier turns: which result running it produced, whether it failed,
   * whether the user sent a requested result. An explanation the user asked
   * for is left out: it goes to the model only with a follow-up about it.
   * Names results by number only; their
   * contents go in the result sections, under the sharing setting.
   */
  private afterwards(database: string, turn: Turn): string[] {
    const record = turn.resultId
      ? this.resultsOf(database).find((r) => r.id === turn.resultId)
      : null;
    return [
      record ? `The user ran it: ${resultLabel(record)}.` : null,
      turn.runError ? `Running it failed: ${turn.runError}` : null,
      turn.resultRequest
        ? `The user ${turn.resultRequest === "declined" ? "declined to send it" : "sent it"}.`
        : null,
    ].filter((line): line is string => line !== null);
  }

  /**
   * Results the model may ask for when sharing is off: numbers and what
   * produced them, never their contents.
   */
  availableResults(database: string): AvailableResult[] {
    const onScreen = this.onScreen[database];
    return this.resultsOf(database)
      .filter((record) => record.card.available())
      .map((record) => ({
        index: record.index,
        label: `Result ${record.index}: ${record.name} (${record.kind}${record.id === onScreen ? ", on screen" : ""}${this.isOutdated(database, record) ? ", outdated" : ""})`,
        onScreen: record.id === onScreen,
        ...(this.isOutdated(database, record)
          ? { outdated: true as const }
          : {}),
      }));
  }

  /**
   * The user's answer to a `request_result` turn. Sending asks the same
   * question again with that one result attached (once, or by turning
   * sharing on); declining ends it there.
   */
  answerResultRequest(
    database: string,
    turnId: string,
    choice: ResultRequestChoice,
    input: AskInput
  ) {
    const turn = this.find(database, turnId);
    if (turn?.outcome?.kind !== "result-request" || turn.resultRequest) {
      return;
    }
    const index = turn.outcome.result;
    const record = this.resultsOf(database).find((r) => r.index === index);
    if (choice === "decline" || !record?.card.available()) {
      this.update(database, turnId, { resultRequest: "declined" });
      this.scheduleSave(database);
      return;
    }
    if (this.isBusy()) return;
    this.update(database, turnId, {
      resultRequest: choice === "share" ? "shared" : "sent-once",
    });
    if (choice === "share") {
      aiAssist.setResultsShared(true);
      this.pinResult(database, record.id);
      void this.ask(turn.question, input);
    } else {
      void this.ask(turn.question, input, { grant: record.id });
    }
  }

  setDraft(text: string) {
    this.draft = text;
  }

  appendToDraft(text: string) {
    const current = this.draft.trimEnd();
    this.draft = current ? `${current} ${text}` : text;
  }

  setSidebarTab(tab: "algorithms" | "ai") {
    this.sidebarTab = tab;
  }

  /** Bumped by `requestFix` so the panel focuses its input. */
  focusRequest = 0;

  /**
   * How a custom algorithm's run on the graph ended: an error is kept on
   * its turn (and offered for fixing), a success clears it.
   */
  noteCustomRun(database: string, id: string, error: string | null) {
    const turn = this.find(database, id);
    if (turn?.outcome?.kind !== "custom-algorithm") return;
    if ((turn.runError ?? null) === error) return;
    this.update(
      database,
      id,
      error ? { runError: error } : { runError: undefined }
    );
    this.scheduleSave(database);
  }

  /**
   * Have the custom algorithm of turn `id`, which failed on the graph,
   * rewritten from its code and the error, as a new turn.
   */
  fixCustomAlgorithm(id: string, input: AskInput) {
    const turn = this.find(input.database, id);
    const outcome = turn?.outcome;
    if (!turn?.runError || outcome?.kind !== "custom-algorithm") return;
    const problem = turn.runError;
    return this.ask(
      `Fix the custom algorithm "${outcome.draft.manifest.name}": when run on this graph it failed with: ${problem}`,
      input,
      {
        customRepair: {
          question: turn.question,
          draft: outcome.draft,
          reason: outcome.reason,
          problem,
        },
      }
    );
  }

  /**
   * Put a question about a query the user ran into the AI panel and show
   * it. Not sent: the user reads it and presses Ask.
   */
  requestFix(question: string) {
    this.sidebarTab = "ai";
    this.draft = question;
    this.focusRequest += 1;
  }

  openProposalOf(database: string): string | null {
    return this.openProposal?.database === database
      ? this.openProposal.id
      : null;
  }

  setOpenProposal(database: string, id: string | null, auto = false) {
    this.openProposal = id ? { database, id, ...(auto ? { auto } : {}) } : null;
  }

  /** Whether the open proposal should run as soon as its inputs are filled. */
  openProposalRunsItself(database: string): boolean {
    return (
      this.openProposal?.database === database &&
      this.openProposal.auto === true
    );
  }

  /**
   * Start a new conversation in `database`. The current one is already
   * saved (persistent workspaces) and stays in the history list.
   */
  clear(database: string) {
    this.cancel(database);
    void this.saveNow(database);
    this.reset(database);
  }

  /** An empty conversation with a new id, and nothing pinned or in focus. */
  private reset(database: string) {
    const ids = { ...this.conversationIds };
    delete ids[database];
    this.conversationIds = ids;
    delete this.startedAt[database];
    this.byDatabase = { ...this.byDatabase, [database]: [] };
    this.results = { ...this.results, [database]: [] };
    this.focus = { ...this.focus, [database]: [] };
    if (this.pinned?.database === database) this.pinned = null;
    const onScreen = { ...this.onScreen };
    delete onScreen[database];
    this.onScreen = onScreen;
    if (this.openProposal?.database === database) this.openProposal = null;
  }

  resultsOf(database: string): readonly ResultRecord[] {
    return this.results[database] ?? [];
  }

  focusOf(database: string): readonly FocusEntry[] {
    return this.focus[database] ?? [];
  }

  pinnedResult(database: string): ResultRecord | null {
    if (this.pinned?.database !== database) return null;
    return (
      this.resultsOf(database).find((r) => r.id === this.pinned!.id) ?? null
    );
  }

  pinResult(database: string, id: string | null) {
    this.pinned = id ? { database, id } : null;
  }

  /**
   * The explanation the next question carries, so the user can follow up
   * on it in the chat; it costs context only then. The one the user chose,
   * else the active one: the newest explanation when every question since
   * it was explained only got an answer (no new draft). Null otherwise.
   */
  explanationFor(
    database: string
  ): { turnId: string; label: string; text: string } | null {
    const turns = this.turns(database);
    const choice =
      this.explanationChoice?.database === database
        ? this.explanationChoice
        : null;
    let turn: Turn | undefined;
    if (choice) {
      turn = choice.turnId
        ? turns.find((t) => t.id === choice.turnId)
        : undefined;
    } else {
      // The newest explanation, by when it was given.
      const explainedAt = (t: Turn) =>
        t.walkthrough?.status === "done" ? (t.walkthrough.at ?? -1) : -1;
      turn = turns.reduce<Turn | undefined>(
        (best, t) =>
          explainedAt(t) >= 0 && (!best || explainedAt(t) > explainedAt(best))
            ? t
            : best,
        undefined
      );
      const onlyAnswers =
        !!turn &&
        turns
          .slice(explainedAt(turn))
          .every(
            (t) =>
              t.status !== "done" ||
              (t.outcome?.kind === "message" &&
                t.outcome.replyKind === "answer")
          );
      if (!onlyAnswers) turn = undefined;
    }
    const state = turn?.walkthrough;
    const outcome = turn?.outcome;
    if (!turn || state?.status !== "done" || !isWalkable(outcome)) return null;
    return {
      turnId: turn.id,
      label: `${walkthroughLabels(outcome.kind).heading}: ${turn.question}`,
      text: explanationText(turn.question, outcome, state.walkthrough),
    };
  }

  /** "Ask about this" on an explanation, or null to send none next. */
  chooseExplanation(database: string, turnId: string | null) {
    this.explanationChoice = { database, turnId };
  }

  /**
   * Keep a result that just appeared on screen, and attach it to the turn
   * whose proposal produced it: the newest algorithm turn for the same
   * algorithm, or query turn with the same query, that has no result yet.
   */
  captureResult(
    database: string,
    result: ResultSource,
    source: {
      algorithmId?: string;
      query?: string;
      /** The graph edit count it was computed on; defaults to the current one. */
      graphRevision?: number;
    }
  ): ResultRecord {
    const turns = this.turns(database);
    const owner = [...turns].reverse().find((turn) => {
      if (turn.resultId || turn.status !== "done" || !turn.outcome)
        return false;
      const outcome = turn.outcome;
      if (source.algorithmId && outcome.kind === "algorithm") {
        return outcome.proposal.algorithm.id === source.algorithmId;
      }
      if (source.algorithmId && outcome.kind === "custom-algorithm") {
        return customAlgorithmId(outcome.draft) === source.algorithmId;
      }
      if (source.query && outcome.kind === "cypher") {
        return outcome.query.trim() === source.query.trim();
      }
      return false;
    });
    const existing = this.resultsOf(database);
    const record: ResultRecord = {
      id: crypto.randomUUID(),
      kind: result.kind,
      title: result.title,
      name: result.name,
      ...(result.unverified ? { unverified: true as const } : {}),
      card: lazyCard(result.build),
      turnId: owner?.id ?? null,
      index: (existing.at(-1)?.index ?? 0) + 1,
      graphRevision: source.graphRevision ?? this.graphRevisionOf(database),
    };
    const all = [...existing, record];
    const kept = all.slice(-MAX_RESULTS);
    // The data behind a result is most of its memory on a large graph. Only
    // the newest keep it; the rest keep a card, built first only when it
    // would be shared anyway.
    for (const r of all.slice(0, -READABLE_RESULTS)) {
      r.card.release(this.keepCards());
    }
    this.results = { ...this.results, [database]: kept };
    if (owner) this.update(database, owner.id, { resultId: record.id });
    this.scheduleSave(database);
    this.onScreen = { ...this.onScreen, [database]: record.id };
    return record;
  }

  /**
   * Earlier results that would go with the next question, newest first: all
   * kept results except the one sent in full (the pinned one, else the one
   * on screen).
   */
  earlierResults(database: string): ResultRecord[] {
    const main = this.pinnedResult(database)?.id ?? this.onScreen[database];
    return this.resultsOf(database)
      .filter((record) => record.id !== main && record.card.available())
      .slice(-EARLIER_RESULTS_SENT)
      .reverse();
  }

  /** The record of the result on screen in `database`, if it is kept. */
  onScreenResult(database: string): ResultRecord | null {
    const id = this.onScreen[database];
    return this.resultsOf(database).find((r) => r.id === id) ?? null;
  }

  /** Whether a result's card is worth building before its data goes. */
  private keepCards() {
    return aiAssist.ready && aiAssist.resultsShared;
  }

  /**
   * Let go of the data of every other workspace's results: only the
   * workspace on screen can be asked about.
   */
  releaseOtherWorkspaces(current: string) {
    for (const [database, records] of Object.entries(this.results)) {
      if (database === current) continue;
      for (const record of records) record.card.release(this.keepCards());
    }
  }

  /**
   * Stop the question running in `database`, or in any workspace when none
   * is given. `reason` replaces "Request cancelled" on the card.
   */
  cancel(database?: string, reason?: string) {
    const plan = this.activePlan;
    if (plan && (database === undefined || plan.database === database)) {
      this.stopPlan(plan.database, plan.turn.id, reason ?? STOPPED_BY_USER);
    }
    const running = this.running;
    if (!running || (database !== undefined && running.database !== database))
      return;
    if (reason) this.cancelReasons.set(running.turn.id, reason);
    this.aborts.get(running.turn.id)?.abort();
  }

  // ---- plan mode ----

  setPlanMode(on: boolean) {
    this.planMode = PLAN_MODE_AVAILABLE && on;
  }

  /** Turn a suggested plan (outside plan mode) into one to edit and approve. */
  editPlan(database: string, turnId: string) {
    const turn = this.find(database, turnId);
    if (turn?.outcome?.kind !== "plan" || turn.planRun) return;
    this.update(database, turnId, { planRun: editingRun(turn.outcome.steps) });
    this.scheduleSave(database);
  }

  /** The user's edits to a plan they have not approved yet. */
  setPlanSteps(database: string, turnId: string, steps: readonly PlanStep[]) {
    const run = this.find(database, turnId)?.planRun;
    if (run?.status !== "editing") return;
    this.update(database, turnId, {
      planRun: { ...run, ...editingRun(steps) },
    });
    this.scheduleSave(database);
  }

  /** Ask for a new plan, with the user's feedback and the plan as it stands. */
  revisePlan(
    database: string,
    turnId: string,
    feedback: string,
    input: AskInput
  ) {
    const run = this.find(database, turnId)?.planRun;
    if (!run) return Promise.resolve(false);
    const current = run.steps
      .map((step, i) => `${i + 1}. [${step.kind}] ${step.request}`)
      .join(" ");
    return this.ask(
      `Revise the plan: ${feedback.trim()} The plan now: ${current}`,
      input,
      { planMode: true }
    );
  }

  /** Stop a plan after the step in progress; the step's question is cancelled. */
  stopPlan(database: string, turnId: string, reason = STOPPED_BY_USER) {
    const run = this.find(database, turnId)?.planRun;
    if (!run || (run.status !== "running" && run.status !== "waiting")) return;
    this.update(database, turnId, {
      planRun: {
        ...run,
        status: "stopped",
        note: reason,
        steps: run.steps.map((step) =>
          step.status === "running" || step.status === "waiting"
            ? { ...step, status: "pending", note: undefined }
            : step
        ),
      },
    });
    const running = this.running;
    if (running?.turn.planStep?.planTurnId === turnId) {
      this.cancelReasons.set(running.turn.id, reason);
      this.aborts.get(running.turn.id)?.abort();
    }
    if (this.openProposal?.database === database) this.openProposal = null;
    this.scheduleSave(database);
  }

  /**
   * Carry out an approved plan from its first unfinished step. Each step is
   * asked like a question, with the results of the plan's earlier steps;
   * its proposal then runs through `executor`. Built-in algorithms with
   * every input filled and checked queries run by themselves; anything else
   * waits for the user, and a step that fails stops the plan.
   */
  async runPlan(
    database: string,
    turnId: string,
    input: AskInput,
    executor: PlanExecutor
  ) {
    const current = () => this.find(database, turnId)?.planRun ?? null;
    const start = current();
    if (!start || start.status === "running" || start.status === "done") {
      return;
    }
    if (this.running !== null || this.activePlan !== null) return;
    const steps = start.steps;
    if (steps.length === 0) return;
    const setRun = (patch: Partial<PlanRun>) => {
      const run = current();
      if (run) this.update(database, turnId, { planRun: { ...run, ...patch } });
    };
    const setStep = (index: number, patch: Partial<PlanStepRun>) => {
      const run = current();
      if (!run) return;
      this.update(database, turnId, {
        planRun: {
          ...run,
          steps: run.steps.map((step, i) =>
            i === index ? { ...step, ...patch } : step
          ),
        },
      });
    };
    const stopped = () => current()?.status === "stopped";
    const fail = (index: number, note: string) => {
      setStep(index, { status: "failed", note });
      setRun({ status: "failed", note });
    };
    setRun({ status: "running", note: undefined });

    for (let index = 0; index < steps.length; index++) {
      const step = current()?.steps[index];
      if (!step || step.status === "done") continue;
      if (stopped()) return this.scheduleSave(database);
      setStep(index, { status: "running", note: undefined });
      const results = (current()?.steps ?? []).flatMap((s) =>
        s.status === "done" && s.resultId ? [s.resultId] : []
      );
      let stepTurnId: string | null = null;
      const asked = await this.ask(step.request, input, {
        planStep: { planTurnId: turnId, index, total: steps.length, results },
        onStart: (id) => (stepTurnId = id),
      });
      if (stopped()) return this.scheduleSave(database);
      const turn = stepTurnId ? this.find(database, stepTurnId) : null;
      if (!asked || !turn) {
        return fail(
          index,
          "The step could not be asked: another question is running."
        );
      }
      setStep(index, { turnId: turn.id });
      if (turn.status !== "done" || !turn.outcome) {
        return fail(index, turn.error?.message ?? "The step failed.");
      }

      const outcome = turn.outcome;
      let ran: StepRunResult | null = null;
      if (outcome.kind === "algorithm" || outcome.kind === "custom-algorithm") {
        const auto = outcome.kind === "algorithm";
        ran = await executor.runProposal(turn, auto, (note) => {
          setStep(index, { status: "waiting", note });
          setRun({ status: "waiting", note });
        });
      } else if (outcome.kind === "cypher") {
        if (outcome.warning) {
          return fail(
            index,
            `The query still has a problem: ${outcome.warning}`
          );
        }
        ran = await executor.runQuery(outcome.query);
      } else if (outcome.kind === "explanation") {
        ran = { ok: true };
      } else if (outcome.kind === "error") {
        return fail(index, outcome.message);
      } else {
        // A question back, a request for a result, a plan: the user answers
        // below, then continues the plan.
        setStep(index, {
          status: "waiting",
          note: "The model answered instead of carrying out this step. Answer it, then continue the plan.",
        });
        setRun({ status: "stopped", note: "Waiting for your answer." });
        return this.scheduleSave(database);
      }
      if (stopped()) return this.scheduleSave(database);
      if (!ran.ok) {
        if (ran.closed) {
          setStep(index, { status: "pending", note: ran.message });
          setRun({ status: "stopped", note: ran.message });
          return this.scheduleSave(database);
        }
        return fail(index, ran.message);
      }
      const record = this.resultsOf(database).find((r) => r.turnId === turn.id);
      setStep(index, {
        status: "done",
        note: undefined,
        ...(record ? { resultId: record.id } : {}),
      });
      setRun({ status: "running", note: undefined });
    }
    setRun({ status: "done", note: undefined });
    this.scheduleSave(database);
  }

  private update(database: string, id: string, patch: Partial<Turn>) {
    this.byDatabase = {
      ...this.byDatabase,
      [database]: this.turns(database).map((turn) =>
        turn.id === id ? { ...turn, ...patch } : turn
      ),
    };
  }

  private find(database: string, id: string) {
    return this.turns(database).find((turn) => turn.id === id) ?? null;
  }

  /**
   * Send a question. `grant` is a result the user agreed to send for this
   * question only, while sharing stays off: it goes as <latest_result> and
   * nothing else from results does.
   */
  /**
   * The conversation up to a turn, for its walkthrough, so a follow-up ("now
   * from Bob") is explained with what it follows. Under the sharing setting,
   * and kept to half the window: the walkthrough's own request is small.
   */
  private walkthroughConversation(database: string, turnId: string) {
    const window = aiAssist.contextWindow.tokens;
    const perToken = aiAssist.charsPerToken ?? DEFAULT_CHARS_PER_TOKEN;
    const fitted = fitHistory(
      this.history(database, aiAssist.resultsShared, turnId),
      Math.floor((window - answerReserve(window)) * perToken * 0.5)
    );
    return conversationSection(fitted.turns, fitted.omitted);
  }

  /**
   * One model call for a turn's explanation (the first one or a follow-up):
   * it holds the one request slot like a question, can be stopped the same
   * way, and is recorded in the usage log. Not part of the conversation.
   */
  private async explanationCall<T>(
    turnId: string,
    input: AskInput,
    detail: string,
    send: (chat: ChatFn) => Promise<T>
  ): Promise<{ ok: true; value: T } | { ok: false; message: string }> {
    const client = aiAssist.client;
    const status: AiStatus | null = aiAssist.status;
    if (!client || !status?.configured) {
      return { ok: false, message: "AI assist is not set up." };
    }
    const abort = new AbortController();
    const trace = newTrace();
    const startedAt = new Date();
    const started = performance.now();
    const record = (
      result: Parameters<typeof buildUsageEntry>[0]["result"],
      failedCallMs?: number
    ) =>
      aiAssist.recordUsage(
        buildUsageEntry({
          id: crypto.randomUUID(),
          startedAt,
          totalMs: performance.now() - started,
          status,
          rulesVersion: RULES_VERSION,
          formatVersion: PROMPT_FORMAT_VERSION,
          persistent: input.persistent,
          trace,
          result,
          failedCallMs,
        })
      );
    this.aborts.set(turnId, abort);
    try {
      const value = await send(async (request) => {
        const reply = await measuredChat(client, request, abort.signal);
        trace.calls.push(reply.meta);
        if (!reply.toolCall) trace.violations.push("plain-text");
        return reply;
      });
      record({ walkthrough: detail });
      return { ok: true, value };
    } catch (error) {
      const known = error instanceof AiAssistError;
      const cancelled =
        abort.signal.aborted || (known && error.code === "cancelled");
      record(
        { error: cancelled ? "cancelled" : known ? error.code : "unknown" },
        known ? error.latencyMs : undefined
      );
      return {
        ok: false,
        message: cancelled
          ? "Cancelled."
          : known
            ? error.message
            : "AI assist failed unexpectedly.",
      };
    } finally {
      this.aborts.delete(turnId);
      this.cancelReasons.delete(turnId);
    }
  }

  /** The explanation's request for a turn, the same each time it is built. */
  private explanationRequest(
    database: string,
    turn: Turn,
    outcome: WalkableOutcome,
    input: AskInput
  ) {
    const facts = walkthroughChoiceFacts(
      turn.question,
      outcome,
      input.algorithms,
      input.graph,
      algorithmFamily
    );
    const request = buildWalkthroughRequest(turn.question, outcome, {
      conversation: this.walkthroughConversation(database, turn.id),
      graph: input.graph,
      algorithms: input.algorithms,
      steps: turn.trace.steps,
      choice: facts,
    });
    return { request, facts };
  }

  /**
   * Ask the model how this turn's draft was written and why (for a built-in
   * algorithm: why it was chosen), and attach the answer to the turn. Sends
   * the question, the draft, the schema and the conversation before it,
   * under the sharing setting. The explanation stays on the card: it goes
   * back to the model only with a follow-up about it.
   */
  async walkThrough(database: string, turnId: string, input: AskInput) {
    const turn = this.find(database, turnId);
    const outcome = turn?.outcome;
    if (!turn || !isWalkable(outcome) || this.isBusy()) return;
    this.update(database, turnId, { walkthrough: { status: "running" } });
    const { request, facts } = this.explanationRequest(
      database,
      turn,
      outcome,
      input
    );
    const result = await this.explanationCall(
      turnId,
      input,
      outcome.kind,
      async (chat) => {
        const reply = await chat(request);
        return reply.toolCall?.name === WALKTHROUGH_TOOL_NAME
          ? readWalkthrough(reply.toolCall.input, outcome, facts)
          : // Plain text instead of the tool: still an account of the draft.
            reply.text.trim()
            ? {
                approach: reply.text.trim().slice(0, 1500),
                parts: [],
                alternatives: null,
                ...(facts
                  ? { choice: { facts, why: null, compared: [] } }
                  : {}),
                dropped: 0,
              }
            : null;
      }
    );
    const state: WalkthroughState = !result.ok
      ? { status: "error", message: result.message }
      : result.value
        ? {
            status: "done",
            walkthrough: result.value,
            at: this.turns(database).length,
          }
        : {
            status: "error",
            message: "The model did not explain the draft. Try again.",
          };
    runInAction(() => this.update(database, turnId, { walkthrough: state }));
    this.scheduleSave(database);
  }

  async ask(
    question: string,
    input: AskInput,
    options: {
      grant?: string;
      /** Ask for a plan to approve instead of an action (plan mode). */
      planMode?: boolean;
      /** A plan step: the plan's earlier results go with it. */
      planStep?: Turn["planStep"] & { results: readonly string[] };
      /** Called with the new turn's id once it is in the conversation. */
      onStart?: (turnId: string) => void;
      /** Rewrite a failed custom algorithm instead of asking the model what to do. */
      customRepair?: CustomRepair;
    } = {}
  ) {
    const text = question.trim();
    const client = aiAssist.client;
    const status: AiStatus | null = aiAssist.status;
    // A plan's own steps may ask while it runs; nothing else may.
    const blocked =
      this.running !== null || (this.activePlan !== null && !options.planStep);
    if (!text || !client || !status?.configured || blocked) {
      return false;
    }

    // The conversation this question belongs to, from its first question.
    this.conversationId(input.database);
    const id = crypto.randomUUID();
    const trace = newTrace();
    const abort = new AbortController();
    const sharing = aiAssist.resultsShared;
    const kept = this.resultsOf(input.database);
    // Approving a plan lets the model see the results of its own steps.
    const planResults = (options.planStep?.results ?? []).flatMap((id) => {
      const record = kept.find((r) => r.id === id);
      return record ? [record] : [];
    });
    const granted = options.grant
      ? (kept.find((r) => r.id === options.grant) ?? null)
      : (planResults.at(-1) ?? null);
    // Result data goes with this question under the setting, or for the one
    // result the user granted, or for the plan's results.
    const resultsShared = sharing || granted !== null;
    const history = this.history(input.database, sharing);
    // The result to discuss: one the user granted or pinned, else the one on
    // screen.
    const pinned = this.pinnedResult(input.database);
    // A result computed before the latest graph edit goes marked as such.
    const marked = (record: ResultRecord | null | undefined) => {
      const card = record?.card.get();
      if (!record || !card) return null;
      return this.isOutdated(input.database, record)
        ? { ...card, outdated: true as const }
        : card;
    };
    const result = granted
      ? marked(granted)
      : sharing
        ? (marked(pinned) ??
          marked(this.onScreenResult(input.database)) ??
          input.currentResult())
        : null;
    const earlier = sharing
      ? this.earlierResults(input.database)
      : planResults.slice(0, -1).reverse();
    const focus = shareableFocus(this.focusOf(input.database), sharing);
    const sawResults =
      result !== null ||
      earlier.length > 0 ||
      focus.some((entry) => entry.source === "result");
    const availableResults = resultsShared
      ? []
      : this.availableResults(input.database);
    const explanation = options.customRepair
      ? null
      : this.explanationFor(input.database);
    this.explanationChoice = null;
    this.pinned = null;
    this.aborts.set(id, abort);
    this.draft = "";
    this.openProposal = null;
    this.byDatabase = {
      ...this.byDatabase,
      [input.database]: [
        ...this.turns(input.database),
        {
          id,
          question: text,
          status: "running",
          stage: "model",
          outcome: null,
          error: null,
          trace: copyTrace(trace),
          usage: null,
          sharedResult: result
            ? {
                title: result.title,
                chars: result.text.length,
                shortened: result.shortened,
              }
            : null,
          context: {
            focus: focus.map((entry) => entry.name),
            earlierResults: earlier.map(resultLabel),
            pinned: !!pinned && sharing,
            ...(explanation ? { explanation: explanation.label } : {}),
          },
          resultId: null,
          sawResults,
          ...(options.planStep
            ? {
                planStep: {
                  planTurnId: options.planStep.planTurnId,
                  index: options.planStep.index,
                  total: options.planStep.total,
                },
              }
            : {}),
        },
      ],
    };
    options.onStart?.(id);

    const earlierResults = earlier.flatMap((record) => {
      const card = record.card.get();
      return card
        ? [
            {
              label: resultLabel(record),
              brief: brief(card),
              unverified: card.unverified,
              ...(this.isOutdated(input.database, record)
                ? { outdated: true as const }
                : {}),
            },
          ]
        : [];
    });
    const sharedChars =
      (result?.text.length ?? 0) +
      earlierResults.reduce((total, item) => total + item.brief.length, 0);
    const startedAt = new Date();
    const started = performance.now();
    const usage = (
      result: Parameters<typeof buildUsageEntry>[0]["result"],
      failedCallMs?: number
    ) => {
      const entry = buildUsageEntry({
        id,
        startedAt,
        totalMs: performance.now() - started,
        status,
        rulesVersion: RULES_VERSION,
        formatVersion: PROMPT_FORMAT_VERSION,
        persistent: input.persistent,
        trace,
        result,
        failedCallMs,
        // Everything that left with this question: the cards, the briefs and
        // whatever the model read with read_result.
        resultChars: sharedChars + trace.readChars,
      });
      aiAssist.recordUsage(entry);
      return entry;
    };

    const style = styleFor(aiAssist.promptStyle, status.local);
    try {
      const outcome = await runAssist(
        text,
        {
          rules: RULES,
          algorithms: input.algorithms,
          graph: input.graph,
          persistent: input.persistent,
          compact: style === "compact",
          style,
          algorithmTools: aiAssist.algorithmTools,
          queryExamples: aiAssist.queryExamples,
          customAlgorithms: customAlgorithmsAllowed(
            aiAssist.customAlgorithms,
            status.local
          )
            ? input.customAlgorithms
            : null,
          history,
          explanation: explanation?.text ?? null,
          contextWindow: aiAssist.contextWindow,
          charsPerToken: aiAssist.charsPerToken,
          resultsShared,
          sampleKeysShared: sharing,
          availableResults,
          result,
          earlierResults,
          focus: focus.map(({ name, table }) => ({ name, table })),
          signal: abort.signal,
          planMode: options.planMode === true,
          ...(options.customRepair
            ? { customRepair: options.customRepair }
            : {}),
        },
        (request) => measuredChat(client, request, abort.signal),
        input.explain,
        trace,
        (stage) =>
          runInAction(() =>
            this.update(input.database, id, { stage, trace: copyTrace(trace) })
          )
      );
      if (abort.signal.aborted) {
        throw new AiAssistError("cancelled", "Request cancelled");
      }
      const entry = usage({ outcome });
      runInAction(() => {
        this.update(input.database, id, {
          status: "done",
          stage: null,
          outcome,
          trace: copyTrace(trace),
          usage: entry,
        });
        // A plan step's proposal is opened by the plan, to run by itself.
        if (outcome.kind === "algorithm" && !options.planStep) {
          this.openProposal = { database: input.database, id };
        }
        // Plan mode: the plan waits for the user to edit and approve it.
        if (outcome.kind === "plan" && options.planMode) {
          this.update(input.database, id, {
            planRun: editingRun(outcome.steps),
          });
        }
        this.focus = {
          ...this.focus,
          [input.database]: nextFocus(
            this.focusOf(input.database),
            mentionedNodes(text, outcome, input.graph.nodes, sawResults)
          ),
        };
      });
      const turn = this.find(input.database, id);
      if (turn) input.onOutcome(turn);
    } catch (error) {
      const known = error instanceof AiAssistError;
      // Work that cannot be interrupted (a compile, a Kuzu check) ends with
      // its own error after a cancel; the cancel is what happened.
      const cancelled =
        abort.signal.aborted || (known && error.code === "cancelled");
      const code = cancelled ? "cancelled" : known ? error.code : "unknown";
      const entry = usage({ error: code }, known ? error.latencyMs : undefined);
      const reason = this.cancelReasons.get(id);
      runInAction(() =>
        this.update(input.database, id, {
          status: cancelled ? "cancelled" : "error",
          stage: null,
          error: {
            code,
            message: cancelled
              ? (reason ?? "Request cancelled")
              : known
                ? error.message
                : "AI assist failed unexpectedly.",
          },
          trace: copyTrace(trace),
          usage: entry,
        })
      );
    } finally {
      this.aborts.delete(id);
      this.cancelReasons.delete(id);
      this.scheduleSave(input.database);
    }
    return true;
  }
}

/** String literals in a query: where a drafted query names nodes. */
const literals = (query: string) =>
  [...query.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)]
    .map((m) => m[1] ?? m[2])
    .join(" ; ");

/**
 * The nodes a finished turn talked about. The user's words count as the
 * user's. The model's proposals count as the user's too, unless the model
 * had seen result data, when a name in them may have come from a result;
 * names taken from an explanation always come from a result.
 */
function mentionedNodes(
  question: string,
  outcome: AssistOutcome<BaseGraphAlgorithm>,
  nodes: AskInput["graph"]["nodes"],
  sawResults: boolean
): FocusEntry[] {
  const named: FocusEntry[] = findNodeMentions(question, nodes).map((node) =>
    toFocus(node, "user")
  );
  const proposed = sawResults ? "result" : "user";
  if (outcome.kind === "algorithm") {
    for (const match of outcome.proposal.resolved) {
      const node = nodes.find(
        (candidate) =>
          `${String(candidate._primaryKeyValue)} (${candidate.tableName})` ===
          match.label
      );
      if (node) named.push(toFocus(node, proposed));
    }
  } else if (outcome.kind === "cypher") {
    named.push(
      ...findNodeMentions(literals(outcome.query), nodes).map((node) =>
        toFocus(node, proposed)
      )
    );
  } else if (outcome.kind === "plan") {
    named.push(
      ...findNodeMentions(
        outcome.steps.map((step) => step.request).join("\n"),
        nodes
      ).map((node) => toFocus(node, proposed))
    );
  } else if (outcome.kind === "explanation") {
    named.push(
      ...findNodeMentions(
        [outcome.summary, ...outcome.findings].join("\n"),
        nodes
      ).map((node) => toFocus(node, "result"))
    );
  }
  return named;
}

/**
 * A model call that also teaches the app about the model's context: the
 * window the frame reports, and how many characters make a token.
 */
async function measuredChat(
  client: NonNullable<typeof aiAssist.client>,
  request: Parameters<NonNullable<typeof aiAssist.client>["chat"]>[0],
  signal: AbortSignal
) {
  const reply = await client.chat(request, signal);
  runInAction(() =>
    // Under the name the app looks it up by; the reply may name a dated
    // version of it.
    aiAssist.noteContext(
      aiAssist.status?.model ?? reply.meta.model,
      reply.meta.contextTokens ?? null,
      measuredCharsPerToken(
        requestChars(request),
        reply.meta.usage?.inputTokens
      )
    )
  );
  return reply;
}

export const conversation = new ConversationStore();
