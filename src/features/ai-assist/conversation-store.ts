import { makeAutoObservable, observable, runInAction } from "mobx";

import type { AiStatus } from "../../../shared/ai-protocol";

import { aiAssist } from "./ai-assist-store";
import {
  newTrace,
  runAssist,
  summarizeOutcome,
  type AssistContext,
  type AssistOutcome,
  type AssistStage,
  type AssistTrace,
  type ExplainFn,
} from "./assistant";
import {
  findNodeMentions,
  nextFocus,
  shareableFocus,
  toFocus,
  type FocusEntry,
} from "./focus";
import { AiAssistError } from "./frame-client";
import { PROMPT_FORMAT_VERSION, type HistoryTurn } from "./prompt-format";
import type { ResultSummary } from "./result-summary";
import { RULES, RULES_VERSION } from "./rules";
import { buildUsageEntry, type UsageEntry } from "./usage-log";

import type { BaseGraphAlgorithm } from "~/features/visualizer/algorithms/implementations";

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
  context: { focus: string[]; earlierResults: string[]; pinned: boolean };
  /** The result produced by running this turn's proposal, once it has run. */
  resultId: string | null;
};

/**
 * A result that appeared on screen during the conversation. The summary is
 * computed when it appears and kept, so the result can still be referred to
 * after another one has replaced it on screen. Local only: it is sent to a
 * model only under the sharing rules.
 */
export type ResultRecord = {
  id: string;
  summary: ResultSummary;
  /** The turn whose proposal produced it, if any. */
  turnId: string | null;
  /** 1-based position among this conversation's results, for labels. */
  index: number;
};

/** How many results are kept per conversation. */
export const MAX_RESULTS = 5;
/** How many of them keep a reader for `read_result` (the newest). */
export const READABLE_RESULTS = 2;
/** How many earlier results are sent, newest first. */
export const EARLIER_RESULTS_SENT = 3;
/** Length of an earlier result's brief: its heading, statistics and top entries. */
export const EARLIER_BRIEF_CHARS = 700;

export const resultLabel = (record: ResultRecord) =>
  `Result ${record.index}: ${record.summary.title}`;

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
  /**
   * Builds the summary of the result currently shown. Called only when the
   * user allows sharing, so nothing is summarised otherwise.
   */
  currentResult: () => ResultSummary | null;
  /** Called once with a finished outcome, to apply it (open a dialog, fill the editor). */
  onOutcome: (turn: Turn) => void;
};

const copyTrace = (trace: AssistTrace): AssistTrace => ({
  calls: [...trace.calls],
  violations: [...trace.violations],
  repairs: trace.repairs,
  explains: [...trace.explains],
  steps: [...trace.steps],
  reasoning: [...trace.reasoning],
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
class ConversationStore {
  byDatabase: Record<string, readonly Turn[]> = {};
  /** Text in the composer, so options and the node picker can add to it. */
  draft = "";
  /** Turn whose algorithm dialog is open. */
  openProposalId: string | null = null;
  results: Record<string, readonly ResultRecord[]> = {};
  focus: Record<string, readonly FocusEntry[]> = {};
  /** The record of the result currently on screen, per workspace. */
  onScreen: Record<string, string> = {};
  /** A result the user chose to ask about next, instead of the one on screen. */
  pinned: { database: string; id: string } | null = null;
  sidebarTab: "algorithms" | "ai" = "algorithms";
  private abort: AbortController | null = null;

  constructor() {
    makeAutoObservable<this, "abort">(this, {
      byDatabase: observable.ref,
      results: observable.ref,
      focus: observable.ref,
      abort: false,
    });
  }

  turns(database: string): readonly Turn[] {
    return this.byDatabase[database] ?? [];
  }

  isBusy(database: string) {
    return this.turns(database).some((turn) => turn.status === "running");
  }

  /**
   * Earlier finished turns, as the model sees them in <conversation>. An
   * explanation's summary is made of result data, so with sharing off it is
   * replaced by a placeholder: turning sharing off must stop result data
   * from reaching the model by any route, history included.
   */
  history(database: string, resultsShared: boolean): HistoryTurn[] {
    return this.turns(database)
      .filter((turn) => turn.status === "done" && turn.outcome)
      .map((turn) => ({
        question: turn.question,
        summary:
          turn.outcome!.kind === "explanation" && !resultsShared
            ? "explained a result (details withheld: result sharing is now off)"
            : summarizeOutcome(turn.outcome!),
      }));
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
   * Put a question about a query the user ran into the AI panel and show
   * it. Not sent: the user reads it and presses Ask.
   */
  requestFix(question: string) {
    this.sidebarTab = "ai";
    this.draft = question;
    this.focusRequest += 1;
  }

  openProposal(id: string | null) {
    this.openProposalId = id;
  }

  clear(database: string) {
    this.cancel();
    this.byDatabase = { ...this.byDatabase, [database]: [] };
    this.results = { ...this.results, [database]: [] };
    this.focus = { ...this.focus, [database]: [] };
    if (this.pinned?.database === database) this.pinned = null;
    const onScreen = { ...this.onScreen };
    delete onScreen[database];
    this.onScreen = onScreen;
    this.openProposalId = null;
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
   * Keep a result that just appeared on screen, and attach it to the turn
   * whose proposal produced it: the newest algorithm turn for the same
   * algorithm, or query turn with the same query, that has no result yet.
   */
  captureResult(
    database: string,
    summary: ResultSummary,
    source: { algorithmId?: string; query?: string }
  ): ResultRecord {
    const turns = this.turns(database);
    const owner = [...turns].reverse().find((turn) => {
      if (turn.resultId || turn.status !== "done" || !turn.outcome)
        return false;
      const outcome = turn.outcome;
      if (source.algorithmId && outcome.kind === "algorithm") {
        return outcome.proposal.algorithm.id === source.algorithmId;
      }
      if (source.query && outcome.kind === "cypher") {
        return outcome.query.trim() === source.query.trim();
      }
      return false;
    });
    const existing = this.resultsOf(database);
    const record: ResultRecord = {
      id: crypto.randomUUID(),
      summary,
      turnId: owner?.id ?? null,
      index: (existing.at(-1)?.index ?? 0) + 1,
    };
    // A reader keeps the result's lists in memory; on a large graph that is
    // most of the result. Only the newest results keep theirs.
    const kept = [...existing, record]
      .slice(-MAX_RESULTS)
      .map((r, i, all) =>
        i < all.length - READABLE_RESULTS && r.summary.read
          ? { ...r, summary: { ...r.summary, read: undefined } }
          : r
      );
    this.results = { ...this.results, [database]: kept };
    if (owner) this.update(database, owner.id, { resultId: record.id });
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
      .filter((record) => record.id !== main)
      .slice(-EARLIER_RESULTS_SENT)
      .reverse();
  }

  cancel() {
    this.abort?.abort();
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

  async ask(question: string, input: AskInput) {
    const text = question.trim();
    const client = aiAssist.client;
    const status: AiStatus | null = aiAssist.status;
    if (
      !text ||
      !client ||
      !status?.configured ||
      this.isBusy(input.database)
    ) {
      return;
    }

    const id = crypto.randomUUID();
    const trace = newTrace();
    const abort = new AbortController();
    const resultsShared = aiAssist.resultsShared;
    const history = this.history(input.database, resultsShared);
    // The result to discuss: one the user pinned, else the one on screen.
    const pinned = this.pinnedResult(input.database);
    const result = resultsShared
      ? (pinned?.summary ?? input.currentResult())
      : null;
    const earlier = resultsShared ? this.earlierResults(input.database) : [];
    const focus = shareableFocus(this.focusOf(input.database), resultsShared);
    this.pinned = null;
    this.abort = abort;
    this.draft = "";
    this.openProposalId = null;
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
            pinned: !!pinned && resultsShared,
          },
          resultId: null,
        },
      ],
    };

    const earlierResults = earlier.map((record) => ({
      label: resultLabel(record),
      brief: brief(record.summary),
    }));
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
        resultChars: sharedChars,
      });
      aiAssist.recordUsage(entry);
      return entry;
    };

    try {
      const outcome = await runAssist(
        text,
        {
          rules: RULES,
          algorithms: input.algorithms,
          graph: input.graph,
          persistent: input.persistent,
          compact: status.local,
          algorithmTools: aiAssist.algorithmTools,
          queryExamples: aiAssist.queryExamples,
          history,
          resultsShared,
          result,
          earlierResults,
          focus: focus.map(({ name, table }) => ({ name, table })),
        },
        (request) => client.chat(request, abort.signal),
        input.explain,
        trace,
        (stage) =>
          runInAction(() =>
            this.update(input.database, id, { stage, trace: copyTrace(trace) })
          )
      );
      const entry = usage({ outcome });
      runInAction(() => {
        this.update(input.database, id, {
          status: "done",
          stage: null,
          outcome,
          trace: copyTrace(trace),
          usage: entry,
        });
        if (outcome.kind === "algorithm") this.openProposalId = id;
        this.focus = {
          ...this.focus,
          [input.database]: nextFocus(
            this.focusOf(input.database),
            mentionedNodes(text, outcome, input.graph.nodes)
          ),
        };
      });
      const turn = this.find(input.database, id);
      if (turn) input.onOutcome(turn);
    } catch (error) {
      const known = error instanceof AiAssistError;
      const code = known ? error.code : "unknown";
      const entry = usage({ error: code }, known ? error.latencyMs : undefined);
      runInAction(() =>
        this.update(input.database, id, {
          status: code === "cancelled" ? "cancelled" : "error",
          stage: null,
          error: {
            code,
            message: known ? error.message : "AI assist failed unexpectedly.",
          },
          trace: copyTrace(trace),
          usage: entry,
        })
      );
    } finally {
      if (this.abort === abort) this.abort = null;
    }
  }
}

/** String literals in a query: where a drafted query names nodes. */
const literals = (query: string) =>
  [...query.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)]
    .map((m) => m[1] ?? m[2])
    .join(" ; ");

/**
 * The nodes a finished turn talked about. The user's words and the model's
 * proposals count as the user's; names taken from an explanation are graph
 * data and are marked as coming from a result.
 */
function mentionedNodes(
  question: string,
  outcome: AssistOutcome<BaseGraphAlgorithm>,
  nodes: AskInput["graph"]["nodes"]
): FocusEntry[] {
  const named: FocusEntry[] = findNodeMentions(question, nodes).map((node) =>
    toFocus(node, "user")
  );
  if (outcome.kind === "algorithm") {
    for (const match of outcome.proposal.resolved) {
      const node = nodes.find(
        (candidate) =>
          `${String(candidate._primaryKeyValue)} (${candidate.tableName})` ===
          match.label
      );
      if (node) named.push(toFocus(node, "user"));
    }
  } else if (outcome.kind === "cypher") {
    named.push(
      ...findNodeMentions(literals(outcome.query), nodes).map((node) =>
        toFocus(node, "user")
      )
    );
  } else if (outcome.kind === "plan") {
    named.push(
      ...findNodeMentions(
        outcome.steps.map((step) => step.request).join("\n"),
        nodes
      ).map((node) => toFocus(node, "user"))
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

export const conversation = new ConversationStore();
