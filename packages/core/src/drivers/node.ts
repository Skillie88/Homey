import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Db, type SqlDriver, type SqlValue } from '../db';

/** node:sqlite driver, used by tests, scripts and server-side tooling. */
export function nodeDriver(path = ':memory:'): SqlDriver & { close(): void } {
  const db = new DatabaseSync(path);
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, params = []) => {
      db.prepare(sql).run(...params);
    },
    all: <T>(sql: string, params: SqlValue[] = []) => db.prepare(sql).all(...params) as T[],
    close: () => db.close(),
  };
}

export function openNodeDb(path = ':memory:'): Db {
  const db = new Db(nodeDriver(path));
  db.migrate();
  return db;
}

export const nodeRandom = (n: number): Uint8Array => new Uint8Array(randomBytes(n));
