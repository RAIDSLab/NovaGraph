/**
 * Saved conversations, in this browser only (IndexedDB on the app's
 * origin). A conversation holds the user's questions, what AI assist
 * proposed, and the result cards that were built; never a result's full
 * data. Only persistent workspaces are saved: an in-memory workspace is
 * gone after a reload, and so is its conversation.
 */
import type { AssistOutcome } from "./assistant";
import type { Turn } from "./conversation-store";
import type { FocusEntry } from "./focus";
import type { ResultSummary } from "./result-summary";

import type { BaseGraphAlgorithm } from "~/features/visualizer/algorithms/implementations";

/** Conversations kept per workspace; the least recently used go first. */
export const MAX_CONVERSATIONS = 50;
/** Turns kept per conversation; the oldest go first. */
export const MAX_TURNS = 200;

export type StoredResult = {
  id: string;
  kind: "algorithm" | "query";
  title: string;
  name: string;
  unverified?: true;
  turnId: string | null;
  index: number;
  /** The card, if one was built; without its reader. */
  card: Omit<ResultSummary, "read"> | null;
  /**
   * The graph's edit count when the result was computed, and the page load
   * it belongs to: counts restart with every page load, so one from another
   * load says nothing about the graph now.
   */
  graph?: { session: string; revision: number };
};

type StoredOutcome =
  | Exclude<
      AssistOutcome<BaseGraphAlgorithm>,
      { kind: "algorithm" } | { kind: "custom-algorithm" }
    >
  | {
      kind: "algorithm";
      algorithmId: string;
      proposal: Omit<
        Extract<AssistOutcome, { kind: "algorithm" }>["proposal"],
        "algorithm"
      >;
      reason: string;
    }
  | Extract<AssistOutcome, { kind: "custom-algorithm" }>;

export type StoredTurn = Omit<Turn, "outcome"> & {
  outcome: StoredOutcome | null;
};

export type StoredConversation = {
  id: string;
  workspace: string;
  /** The first question, for the list. */
  title: string;
  createdAt: string;
  updatedAt: string;
  turns: StoredTurn[];
  results: StoredResult[];
  focus: FocusEntry[];
};

/** What the history list shows, without loading every turn. */
export type ConversationMeta = Pick<
  StoredConversation,
  "id" | "workspace" | "title" | "createdAt" | "updatedAt"
> & { turns: number };

export const metaOf = (c: StoredConversation): ConversationMeta => ({
  id: c.id,
  workspace: c.workspace,
  title: c.title,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
  turns: c.turns.length,
});

export interface HistoryBackend {
  list(workspace: string): Promise<ConversationMeta[]>;
  get(id: string): Promise<StoredConversation | null>;
  put(conversation: StoredConversation): Promise<void>;
  delete(id: string): Promise<void>;
  deleteWorkspace(workspace: string): Promise<void>;
  clear(): Promise<void>;
}

const newestFirst = (a: ConversationMeta, b: ConversationMeta) =>
  b.updatedAt.localeCompare(a.updatedAt);

/** For tests, and when IndexedDB is unavailable (some private windows). */
export class MemoryHistory implements HistoryBackend {
  private items = new Map<string, StoredConversation>();

  async list(workspace: string) {
    return [...this.items.values()]
      .filter((c) => c.workspace === workspace)
      .map(metaOf)
      .sort(newestFirst);
  }
  async get(id: string) {
    const found = this.items.get(id);
    return found ? structuredClone(found) : null;
  }
  async put(conversation: StoredConversation) {
    this.items.set(conversation.id, structuredClone(conversation));
  }
  async delete(id: string) {
    this.items.delete(id);
  }
  async deleteWorkspace(workspace: string) {
    for (const [id, c] of this.items) {
      if (c.workspace === workspace) this.items.delete(id);
    }
  }
  async clear() {
    this.items.clear();
  }
}

const DB_NAME = "novagraph-ai-history";
const STORE = "conversations";

const promised = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

export class IndexedDbHistory implements HistoryBackend {
  private db: Promise<IDBDatabase> | null = null;

  private open() {
    this.db ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, {
          keyPath: "id",
        });
        store.createIndex("workspace", "workspace");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.db;
  }

  private async byWorkspace(workspace: string) {
    const db = await this.open();
    const index = db
      .transaction(STORE, "readonly")
      .objectStore(STORE)
      .index("workspace");
    return promised<StoredConversation[]>(index.getAll(workspace));
  }

  async list(workspace: string) {
    return (await this.byWorkspace(workspace)).map(metaOf).sort(newestFirst);
  }

  async get(id: string) {
    const db = await this.open();
    const store = db.transaction(STORE, "readonly").objectStore(STORE);
    return (
      (await promised<StoredConversation | undefined>(store.get(id))) ?? null
    );
  }

  async put(conversation: StoredConversation) {
    const db = await this.open();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(conversation);
    await done(tx);
  }

  async delete(id: string) {
    const db = await this.open();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(id);
    await done(tx);
  }

  async deleteWorkspace(workspace: string) {
    const ids = (await this.byWorkspace(workspace)).map((c) => c.id);
    const db = await this.open();
    const tx = db.transaction(STORE, "readwrite");
    for (const id of ids) tx.objectStore(STORE).delete(id);
    await done(tx);
  }

  async clear() {
    const db = await this.open();
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    await done(tx);
  }
}

export function defaultHistoryBackend(): HistoryBackend {
  try {
    if (typeof indexedDB !== "undefined") return new IndexedDbHistory();
  } catch {
    // Blocked storage: keep conversations for this session only.
  }
  return new MemoryHistory();
}

// ---- turns and results to and from what is saved ----

const INTERRUPTED = "Interrupted: the page was closed while this was running.";

export function storeTurn(turn: Turn): StoredTurn {
  const { outcome, ...rest } = turn;
  const base: StoredTurn = { ...rest, outcome: null, stage: null };
  // A walkthrough cannot go on after a reload: it can be asked for again.
  if (turn.walkthrough?.status === "running") delete base.walkthrough;
  // A plan cannot go on running after a reload: it can be continued.
  const run = turn.planRun;
  if (run && (run.status === "running" || run.status === "waiting")) {
    base.planRun = {
      ...run,
      status: "stopped",
      note: INTERRUPTED,
      steps: run.steps.map((step) =>
        step.status === "running" || step.status === "waiting"
          ? { ...step, status: "pending", note: undefined }
          : step
      ),
    };
  }
  if (turn.status === "running") {
    return {
      ...base,
      status: "error",
      error: { code: "interrupted", message: INTERRUPTED },
    };
  }
  if (!outcome) return base;
  if (outcome.kind === "algorithm") {
    const { algorithm, ...proposal } = outcome.proposal;
    return {
      ...base,
      outcome: {
        kind: "algorithm",
        algorithmId: algorithm.id,
        proposal,
        reason: outcome.reason,
      },
    };
  }
  return { ...base, outcome };
}

export function restoreTurn(
  stored: StoredTurn,
  algorithms: readonly BaseGraphAlgorithm[]
): Turn {
  const { outcome, ...rest } = stored;
  if (outcome?.kind !== "algorithm") {
    return { ...rest, outcome: outcome as Turn["outcome"] };
  }
  const algorithm = algorithms.find((a) => a.id === outcome.algorithmId);
  if (!algorithm) {
    return {
      ...rest,
      outcome: {
        kind: "error",
        message: `The proposed algorithm (${outcome.algorithmId}) is no longer available.`,
      },
    };
  }
  return {
    ...rest,
    outcome: {
      kind: "algorithm",
      proposal: { ...outcome.proposal, algorithm },
      reason: outcome.reason,
    },
  };
}

export function storeResult(record: {
  id: string;
  kind: StoredResult["kind"];
  title: string;
  name: string;
  unverified?: true;
  turnId: string | null;
  index: number;
  card: { peek(): ResultSummary | null };
  graphRevision: number | null;
}): StoredResult {
  const built = record.card.peek();
  let card: StoredResult["card"] = null;
  if (built) {
    const copy: ResultSummary = { ...built };
    delete copy.read;
    card = copy;
  }
  return {
    id: record.id,
    kind: record.kind,
    title: record.title,
    name: record.name,
    ...(record.unverified ? { unverified: true as const } : {}),
    turnId: record.turnId,
    index: record.index,
    card,
    ...(record.graphRevision === null
      ? {}
      : { graph: { session: PAGE_SESSION, revision: record.graphRevision } }),
  };
}

/** This page load, for the graph edit counts stored with results. */
export const PAGE_SESSION = crypto.randomUUID();
