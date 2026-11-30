import { Db, type SqlDriver, type SqlValue } from '@homey/core';
// @ts-expect-error sql.js ships no types for the asm build
import initSqlJs from 'sql.js/dist/sql-asm.js';

/**
 * Browser build (the demo, and the app after signing in on the website): SQLite compiled to
 * JavaScript, kept in the browser's IndexedDB. One database per use: "demo" for the example
 * guesthouse, "u-<account>" for a signed-in account, so two people on one computer never see each
 * other's books. Not encrypted and without a PIN: the phone app is the place for that.
 */
const IDB_NAME = 'homesty';
const IDB_STORE = 'databases';
const RESET_KEY = 'homesty.reset';

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = globalThis.indexedDB.open(IDB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(IDB_STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}
async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = run(db.transaction(IDB_STORE, mode).objectStore(IDB_STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

let current = 'demo';

export async function openDatabase(name = 'demo'): Promise<Db> {
  current = name;
  const SQL = await initSqlJs();
  // ?reset=<number> (the demo's "start again"): forget what this browser had, once per number, so
  // reloading the page afterwards keeps what the visitor did since. Never applies to an account.
  if (name === 'demo') {
    try {
      const asked = new URLSearchParams(globalThis.location?.search ?? '').get('reset');
      if (asked && globalThis.localStorage?.getItem(RESET_KEY) !== asked) {
        await withStore('readwrite', (s) => s.delete(name));
        globalThis.localStorage?.setItem(RESET_KEY, asked);
      }
      // Earlier versions kept the demo in localStorage; that copy is no longer used.
      globalThis.localStorage?.removeItem('homey.db.v1');
    } catch {
      /* no storage or address bar: nothing to reset */
    }
  }
  let saved: Uint8Array | undefined;
  try {
    saved = await withStore<Uint8Array | undefined>('readonly', (s) => s.get(name));
  } catch {
    /* private window without storage: work in memory */
  }
  const sqlite = saved ? new SQL.Database(saved) : new SQL.Database();
  const driver: SqlDriver = {
    exec: (sql) => {
      sqlite.run(sql);
    },
    run: (sql, params: SqlValue[] = []) => {
      sqlite.run(sql, params);
    },
    all: <T>(sql: string, params: SqlValue[] = []) => {
      const stmt = sqlite.prepare(sql);
      const rows: T[] = [];
      try {
        stmt.bind(params);
        while (stmt.step()) rows.push(stmt.getAsObject() as T);
      } finally {
        stmt.free();
      }
      return rows;
    },
  };
  const db = new Db(driver);
  db.migrate();

  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<unknown> = Promise.resolve();
  const save = () => {
    timer = null;
    // Removed on purpose (signing out on a shared computer): never written back.
    if (wiped.has(name)) return writing;
    writing = withStore('readwrite', (s) => s.put(sqlite.export(), name)).catch(() => undefined);
    return writing;
  };
  db.subscribe(() => {
    if (timer) clearTimeout(timer);
    // Short wait: one save for the writes of one tap, and little to lose when the page is reloaded straight after.
    timer = setTimeout(save, 50);
  });
  // Leaving the page: write what is still waiting.
  globalThis.addEventListener?.('pagehide', () => timer && (clearTimeout(timer), save()));
  globalThis.document?.addEventListener?.('visibilitychange', () => globalThis.document.visibilityState === 'hidden' && timer && (clearTimeout(timer), save()));
  flush = async () => {
    if (timer) {
      clearTimeout(timer);
      await save();
    } else await writing;
  };
  return db;
}

let flush: () => Promise<void> = async () => undefined;

/** Writes what is still waiting and resolves once IndexedDB has it: call before reloading the page. */
export function flushDatabase(): Promise<void> {
  return flush();
}

/** Names removed while this page is open: their open copy is never saved again. */
const wiped = new Set<string>();

/** Removes the stored database (the one that is open, unless another is named). */
export async function wipeDatabase(name = current): Promise<void> {
  wiped.add(name);
  await flush(); // a save already under way finishes first, then the delete wins
  await withStore('readwrite', (s) => s.delete(name)).catch(() => undefined);
}

export const random = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const isEncrypted = false;
