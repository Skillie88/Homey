import { Db, type SqlDriver, type SqlValue } from '@homey/core';
// @ts-expect-error sql.js ships no types for the asm build
import initSqlJs from 'sql.js/dist/sql-asm.js';

/**
 * Browser build (preview and web dashboard): SQLite compiled to JavaScript, persisted to
 * localStorage. Not encrypted — the Android app is the product, this is for demos and testing.
 */
const STORE_KEY = 'homey.db.v1';
const RESET_KEY = 'homey.reset';

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function openDatabase(): Promise<Db> {
  const SQL = await initSqlJs();
  // ?reset=<number> (the demo's "start again"): forget what this browser had, once per number, so
  // reloading the page afterwards keeps what the visitor did since.
  try {
    const asked = new URLSearchParams(globalThis.location?.search ?? '').get('reset');
    if (asked && globalThis.localStorage?.getItem(RESET_KEY) !== asked) {
      globalThis.localStorage?.removeItem(STORE_KEY);
      globalThis.localStorage?.setItem(RESET_KEY, asked);
    }
  } catch {
    /* no storage or address bar: nothing to reset */
  }
  const saved = globalThis.localStorage?.getItem(STORE_KEY);
  const sqlite = saved ? new SQL.Database(fromBase64(saved)) : new SQL.Database();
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
  db.subscribe(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        globalThis.localStorage?.setItem(STORE_KEY, toBase64(sqlite.export()));
      } catch {
        /* storage full: the preview keeps working in memory */
      }
    }, 300);
  });
  return db;
}

export async function wipeDatabase(): Promise<void> {
  globalThis.localStorage?.removeItem(STORE_KEY);
}

export const random = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n));
export const isEncrypted = false;
