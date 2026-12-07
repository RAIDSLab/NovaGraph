import type { StorageLike } from "./key-store";

const DB_NAME = "ng-ai";
const STORE = "entries";
const CHANNEL = "ng-ai:storage";

type Change = { key: string; value: string | null };

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB failed"));
  });
}

function openDb(): Promise<IDBDatabase> {
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => {
    if (!req.result.objectStoreNames.contains(STORE)) {
      req.result.createObjectStore(STORE);
    }
  };
  return request(req);
}

/**
 * IndexedDB behind the synchronous `StorageLike` shape `KeyStore` uses. All
 * entries are read into memory once at startup; reads come from memory and
 * writes update memory at once and go to IndexedDB in the background (one
 * connection, so they land in order). Other tabs of the frame hear about
 * writes over a BroadcastChannel and update their copy.
 */
export class IdbStorage implements StorageLike {
  private constructor(
    private readonly db: IDBDatabase | null,
    private readonly entries: Map<string, string>,
    private readonly channel: BroadcastChannel | null
  ) {
    if (channel) {
      channel.onmessage = (event: MessageEvent<Change>) => {
        const { key, value } = event.data;
        if (value === null) entries.delete(key);
        else entries.set(key, value);
      };
    }
  }

  /**
   * Open the database and load every entry. Entries still in `legacy` (the
   * localStorage this frame used before) under `prefix` move here once. When
   * IndexedDB is unavailable the store lives in memory for this page only.
   */
  static async open(legacy?: Storage, prefix = "ng-ai:"): Promise<IdbStorage> {
    let db: IDBDatabase | null = null;
    const entries = new Map<string, string>();
    try {
      db = await openDb();
      const tx = db.transaction(STORE, "readonly");
      const store = tx.objectStore(STORE);
      const [keys, values] = await Promise.all([
        request(store.getAllKeys()),
        request(store.getAll()),
      ]);
      keys.forEach((key, i) => {
        if (typeof key === "string" && typeof values[i] === "string") {
          entries.set(key, values[i] as string);
        }
      });
    } catch {
      db = null;
    }
    const channel =
      db && typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel(CHANNEL)
        : null;
    const storage = new IdbStorage(db, entries, channel);
    if (legacy) storage.migrate(legacy, prefix);
    return storage;
  }

  private migrate(legacy: Storage, prefix: string) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < legacy.length; i++) {
        const key = legacy.key(i);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const value = legacy.getItem(key);
        if (value !== null && !this.entries.has(key)) this.setItem(key, value);
        legacy.removeItem(key);
      }
    } catch {
      // localStorage blocked: nothing to move.
    }
  }

  private persist(change: Change) {
    this.channel?.postMessage(change);
    if (!this.db) return;
    try {
      const store = this.db.transaction(STORE, "readwrite").objectStore(STORE);
      if (change.value === null) store.delete(change.key);
      else store.put(change.value, change.key);
    } catch {
      // Quota or a closed connection: the memory copy still holds the value
      // for this page.
    }
  }

  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    if (this.entries.get(key) === value) return;
    this.entries.set(key, value);
    this.persist({ key, value });
  }

  removeItem(key: string) {
    if (!this.entries.has(key)) return;
    this.entries.delete(key);
    this.persist({ key, value: null });
  }
}
