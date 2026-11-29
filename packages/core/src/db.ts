import { businessDate } from './dates';
import { randomId, type RandomBytes } from './ids';
import { MIGRATIONS, SCHEMA_VERSION, TABLE_BY_NAME, sqliteAddColumn, sqliteDDL } from './schema';

export type SqlValue = string | number | null;
export type Row = Record<string, SqlValue>;

/**
 * Minimal synchronous SQLite driver. Implemented by expo-sqlite on the device,
 * node:sqlite in tests and sql.js in the browser.
 */
export interface SqlDriver {
  exec(sql: string): void;
  run(sql: string, params?: SqlValue[]): void;
  all<T = Row>(sql: string, params?: SqlValue[]): T[];
}

export class Db {
  private depth = 0;
  /** True once Cloud sync is enabled: writes are then also recorded in the sync outbox. */
  trackOutbox = false;
  /** Bumped after every committed write transaction; the UI subscribes to it. */
  version = 0;
  private listeners = new Set<() => void>();

  constructor(readonly driver: SqlDriver) {}

  /**
   * Brings the database up to this app's schema, in one transaction: if anything fails, the database
   * stays exactly as the older app left it. Never removes or changes what is there.
   */
  migrate(): void {
    this.driver.exec('PRAGMA foreign_keys = OFF');
    this.tx(() => {
      const hasMeta = this.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'").length > 0;
      const row = hasMeta ? this.get<{ value: string }>("SELECT value FROM meta WHERE key = 'schema_version'") : undefined;
      const from = row ? Number(row.value) : null;
      // Written by a newer app (a browser copy, a phone that was not updated): this app does not know
      // what the newer columns mean, so it does not touch them. The owner updates the app.
      if (from !== null && from > SCHEMA_VERSION) {
        throw new DomainError('database_newer_than_app', 'This data was saved by a newer version of Homesty. Update the app to open it; nothing has been changed.', { version: from });
      }
      // Tables first, then the columns an older app did not have, then indexes and triggers, which may
      // be on such a column. CREATE TABLE IF NOT EXISTS leaves the tables of an older app as they were.
      const ddl = sqliteDDL();
      const isTable = (stmt: string) => stmt.startsWith('CREATE TABLE');
      for (const stmt of ddl.filter(isTable)) this.driver.exec(stmt);
      if (from === null) {
        this.run("INSERT INTO meta (key, value) VALUES ('schema_version', ?)", [String(SCHEMA_VERSION)]);
      } else {
        for (const step of MIGRATIONS) {
          if (step.version <= from) continue;
          for (const [table, column] of step.addColumns) {
            const has = this.all<{ name: string }>(`PRAGMA table_info(${table})`).some((c) => c.name === column);
            if (!has) this.driver.exec(sqliteAddColumn(table, column));
          }
        }
      }
      for (const stmt of ddl.filter((s) => !isTable(s))) this.driver.exec(stmt);
      if (from !== null && from < SCHEMA_VERSION) this.run("UPDATE meta SET value = ? WHERE key = 'schema_version'", [String(SCHEMA_VERSION)]);
    });
  }

  run(sql: string, params: SqlValue[] = []): void {
    this.driver.run(sql, params);
  }

  all<T = Row>(sql: string, params: SqlValue[] = []): T[] {
    return this.driver.all<T>(sql, params);
  }

  get<T = Row>(sql: string, params: SqlValue[] = []): T | undefined {
    return this.driver.all<T>(sql, params)[0];
  }

  /** Scalar helper: first column of the first row, or `fallback`. */
  scalar<T extends SqlValue>(sql: string, params: SqlValue[] = [], fallback: T): T {
    const row = this.driver.all<Row>(sql, params)[0];
    if (!row) return fallback;
    const v = Object.values(row)[0];
    return (v ?? fallback) as T;
  }

  /** Run `fn` atomically. Nested calls join the outer transaction. */
  tx<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth++;
      try {
        return fn();
      } finally {
        this.depth--;
      }
    }
    this.driver.exec('BEGIN IMMEDIATE');
    this.depth = 1;
    let result: T;
    try {
      result = fn();
      this.driver.exec('COMMIT');
    } catch (e) {
      try {
        this.driver.exec('ROLLBACK');
      } catch {
        /* the original error matters more */
      }
      throw e;
    } finally {
      this.depth = 0;
    }
    this.version++;
    for (const l of this.listeners) l();
    return result;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  insert(table: string, row: Row): void {
    const cols = Object.keys(row);
    this.run(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      cols.map((c) => row[c] ?? null),
    );
    this.enqueue(table, row.id as string);
  }

  update(table: string, id: string, patch: Row): void {
    const def = TABLE_BY_NAME[table];
    if (def?.kind === 'A') throw new Error(`${table} is append-only`);
    const cols = Object.keys(patch);
    if (cols.length === 0) return;
    this.run(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
      ...cols.map((c) => patch[c] ?? null),
      id,
    ]);
    this.enqueue(table, id);
  }

  private enqueue(table: string, id: string): void {
    if (!this.trackOutbox || !TABLE_BY_NAME[table] || !id) return;
    this.run('INSERT INTO sync_outbox (table_name, row_id) VALUES (?, ?)', [table, id]);
  }

  getMeta(key: string): string | null {
    return this.scalar<string | null>('SELECT value FROM meta WHERE key = ?', [key], null);
  }

  setMeta(key: string, value: string | null): void {
    this.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
      key,
      value,
    ]);
  }
}

/** Everything an event function needs: the database plus who/when/where. */
export interface Ctx {
  db: Db;
  propertyId: string;
  userId: string;
  deviceId: string;
  /** Current instant, ISO-8601 UTC. */
  now(): string;
  /** Current business date in the property's timezone. */
  today(): string;
  newId(): string;
}

export interface CtxOptions {
  db: Db;
  propertyId: string;
  userId: string;
  deviceId: string;
  random: RandomBytes;
  clock?: () => Date;
  tzOffsetMin?: number;
}

export function createCtx(o: CtxOptions): Ctx {
  const clock = o.clock ?? (() => new Date());
  const tz = o.tzOffsetMin ?? 330;
  return {
    db: o.db,
    propertyId: o.propertyId,
    userId: o.userId,
    deviceId: o.deviceId,
    now: () => clock().toISOString(),
    today: () => businessDate(clock().toISOString(), tz),
    newId: () => randomId(o.random),
  };
}

/** Stamp helper for master-data rows. */
export function stamp(ctx: Ctx): { updated_at: string; updated_by_device: string } {
  return { updated_at: ctx.now(), updated_by_device: ctx.deviceId };
}

export function audit(ctx: Ctx, action: string, entity: string, entityId: string | null, detail?: unknown): void {
  ctx.db.insert('audit_log', {
    id: ctx.newId(),
    property_id: ctx.propertyId,
    at: ctx.now(),
    user_id: ctx.userId,
    device_id: ctx.deviceId,
    action,
    entity,
    entity_id: entityId,
    detail_json: detail === undefined ? null : JSON.stringify(detail),
  });
}

export class DomainError extends Error {
  /** `code` is an i18n key under `errors.` so the UI can show a translated message. */
  constructor(
    readonly code: string,
    message?: string,
    readonly vars: Record<string, string | number> = {},
  ) {
    super(message ?? code);
    this.name = 'DomainError';
  }
}
