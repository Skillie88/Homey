import { type Ctx, type Db, type Row, type SqlValue } from './db';
import { TABLES, TABLE_BY_NAME } from './schema';

/**
 * Outbox sync for the Cloud plan.
 *  - Every local write records (table, id) in sync_outbox inside the same transaction.
 *  - push sends the current state of those rows; the server ignores append-only rows it already has
 *    and applies master-data rows only when they are newer (last write wins).
 *  - pull fetches everything after the last server sequence number seen and applies it the same way.
 * Both directions are idempotent: sending or receiving a batch twice changes nothing.
 */

export interface SyncRow {
  table: string;
  row: Row;
}

export interface PulledRow extends SyncRow {
  seq: number;
}

export interface SyncTransport {
  push(propertyId: string, deviceId: string, rows: SyncRow[]): Promise<{ accepted: number }>;
  pull(propertyId: string, deviceId: string, since: number, limit: number): Promise<{ rows: PulledRow[]; cursor: number; more: boolean }>;
}

const CURSOR_KEY = 'sync_cursor';
const ENABLED_KEY = 'sync_enabled';
const CONFLICTS_KEY = 'sync_conflicts';

export function isSyncEnabled(db: Db): boolean {
  return db.getMeta(ENABLED_KEY) === '1';
}

/** Turn outbox tracking on. On first activation every existing row is queued so the server gets full history. */
export function enableSync(db: Db): void {
  if (!isSyncEnabled(db)) {
    db.tx(() => {
      db.setMeta(ENABLED_KEY, '1');
      for (const def of TABLES) {
        db.run(`INSERT INTO sync_outbox (table_name, row_id) SELECT '${def.name}', id FROM ${def.name}`);
      }
    });
  }
  db.trackOutbox = true;
}

/** Call once after opening the database so tracking matches the saved setting. */
export function restoreSyncState(db: Db): void {
  db.trackOutbox = isSyncEnabled(db);
}

export function pendingCount(db: Db): number {
  return db.scalar<number>('SELECT COUNT(*) FROM (SELECT DISTINCT table_name, row_id FROM sync_outbox)', [], 0);
}

/** Order master data before the facts that reference it, so a partially applied batch is still coherent. */
const TABLE_ORDER = new Map(TABLES.map((d, i) => [d.name, i]));

function readOutbox(db: Db, limit: number): { maxSeq: number; rows: SyncRow[] } {
  const items = db.all<{ seq: number; table_name: string; row_id: string }>('SELECT seq, table_name, row_id FROM sync_outbox ORDER BY seq LIMIT ?', [limit]);
  if (items.length === 0) return { maxSeq: 0, rows: [] };
  const seen = new Set<string>();
  const rows: SyncRow[] = [];
  for (const item of items) {
    const key = `${item.table_name}|${item.row_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const row = db.get<Row>(`SELECT * FROM ${item.table_name} WHERE id = ?`, [item.row_id]);
    if (row) rows.push({ table: item.table_name, row });
  }
  rows.sort((a, b) => (TABLE_ORDER.get(a.table) ?? 0) - (TABLE_ORDER.get(b.table) ?? 0));
  return { maxSeq: items[items.length - 1].seq, rows };
}

/** True when (updated_at, device) of `a` is strictly newer than `b`. Device id breaks exact ties. */
export function isNewer(a: Row, b: Row): boolean {
  const at = String(a.updated_at ?? '');
  const bt = String(b.updated_at ?? '');
  if (at !== bt) return at > bt;
  return String(a.updated_by_device ?? '') > String(b.updated_by_device ?? '');
}

/** Apply rows received from the server. Returns how many changed something locally. */
export function applyPulled(db: Db, rows: SyncRow[]): number {
  let changed = 0;
  const conflicts: string[] = [];
  const wasTracking = db.trackOutbox;
  db.trackOutbox = false;
  try {
    db.tx(() => {
      for (const { table, row } of rows) {
        const def = TABLE_BY_NAME[table];
        if (!def) continue;
        const cols = Object.keys(def.cols);
        const values = (): SqlValue[] => cols.map((c) => row[c] ?? null);
        const existing = db.get<Row>(`SELECT * FROM ${table} WHERE id = ?`, [row.id as string]);
        if (!existing) {
          db.run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, values());
          changed++;
        } else if (def.kind === 'M' && isNewer(row, existing)) {
          const set = cols.filter((c) => c !== 'id');
          db.run(`UPDATE ${table} SET ${set.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...set.map((c) => row[c] ?? null), row.id as string]);
          changed++;
        } else if (def.kind === 'A' && table === 'journal_lines' && existing.base_minor !== row.base_minor) {
          // Two devices posted the same "happens once" fact with different amounts (e.g. a different
          // exchange rate at check-in). Local rows are never rewritten; the difference is surfaced so
          // the owner can correct it with a visible adjusting entry instead of a silent overwrite.
          conflicts.push(String(row.id));
        }
      }
      if (conflicts.length > 0) {
        const known = new Set<string>(JSON.parse(db.getMeta(CONFLICTS_KEY) ?? '[]') as string[]);
        for (const id of conflicts) known.add(id);
        db.setMeta(CONFLICTS_KEY, JSON.stringify([...known]));
      }
    });
  } finally {
    db.trackOutbox = wasTracking;
  }
  return changed;
}

/** Journal line ids where this device and the server disagree (see `applyPulled`). Normally empty. */
export function syncConflicts(db: Db): string[] {
  return JSON.parse(db.getMeta(CONFLICTS_KEY) ?? '[]') as string[];
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  applied: number;
}

type SyncCtx = Pick<Ctx, 'db' | 'propertyId' | 'deviceId'>;

/** Send everything in the outbox. A batch leaves the outbox only after the server confirmed it. */
export async function pushPending(ctx: SyncCtx, transport: SyncTransport, batchSize = 200): Promise<number> {
  const { db } = ctx;
  let pushed = 0;
  for (;;) {
    const batch = readOutbox(db, batchSize);
    if (batch.maxSeq === 0) break;
    if (batch.rows.length > 0) await transport.push(ctx.propertyId, ctx.deviceId, batch.rows);
    // Only now, with the server's confirmation, is the batch removed. A crash before this line just resends it.
    db.tx(() => db.run('DELETE FROM sync_outbox WHERE seq <= ?', [batch.maxSeq]));
    pushed += batch.rows.length;
  }
  return pushed;
}

/**
 * Fetch and apply everything after the last server sequence number seen. Works without pushing, so
 * a device whose subscription has lapsed can still receive (and export) its data.
 */
export async function pullNew(ctx: SyncCtx, transport: SyncTransport, batchSize = 200): Promise<{ pulled: number; applied: number }> {
  const { db } = ctx;
  const result = { pulled: 0, applied: 0 };
  for (;;) {
    const since = Number(db.getMeta(CURSOR_KEY) ?? '0');
    const page = await transport.pull(ctx.propertyId, ctx.deviceId, since, batchSize);
    if (page.rows.length > 0) {
      result.pulled += page.rows.length;
      result.applied += applyPulled(db, page.rows);
    }
    if (page.cursor > since) db.tx(() => db.setMeta(CURSOR_KEY, String(page.cursor)));
    if (!page.more) break;
  }
  return result;
}

/** One full sync round: push everything pending, then pull everything new. Safe to call at any time. */
export async function syncOnce(ctx: SyncCtx, transport: SyncTransport, batchSize = 200): Promise<SyncResult> {
  const pushed = await pushPending(ctx, transport, batchSize);
  const { pulled, applied } = await pullNew(ctx, transport, batchSize);
  ctx.db.tx(() => ctx.db.setMeta('last_sync_at', new Date().toISOString()));
  return { pushed, pulled, applied };
}

/**
 * Reference implementation of the server's merge rules, used by tests and mirrored 1:1 by the
 * Postgres functions in supabase/migrations (sync_push / sync_pull).
 */
export class MemorySyncServer implements SyncTransport {
  private seq = 0;
  private store = new Map<string, { table: string; row: Row; seq: number }>();
  /** Test hook: throw after this many rows of the next push were applied (simulates a dropped connection). */
  failAfter: number | null = null;

  async push(propertyId: string, _deviceId: string, rows: SyncRow[]): Promise<{ accepted: number }> {
    let accepted = 0;
    let handled = 0;
    for (const { table, row } of rows) {
      if (this.failAfter !== null && handled >= this.failAfter) {
        this.failAfter = null;
        throw new Error('connection lost');
      }
      handled++;
      const def = TABLE_BY_NAME[table];
      if (!def || row.property_id !== propertyId) continue;
      const key = `${table}|${row.id}`;
      const existing = this.store.get(key);
      if (!existing || (def.kind === 'M' && isNewer(row, existing.row))) {
        this.store.set(key, { table, row: { ...row }, seq: ++this.seq });
        accepted++;
      }
    }
    return { accepted };
  }

  async pull(propertyId: string, _deviceId: string, since: number, limit: number): Promise<{ rows: PulledRow[]; cursor: number; more: boolean }> {
    const all = [...this.store.values()].filter((e) => e.seq > since && e.row.property_id === propertyId).sort((a, b) => a.seq - b.seq);
    const page = all.slice(0, limit);
    return {
      rows: page.map((e) => ({ table: e.table, row: { ...e.row }, seq: e.seq })),
      cursor: page.length > 0 ? page[page.length - 1].seq : since,
      more: all.length > page.length,
    };
  }

  get lastSeq(): number {
    return this.seq;
  }

  count(table: string): number {
    return [...this.store.values()].filter((e) => e.table === table).length;
  }

  sumBase(): number {
    return [...this.store.values()].filter((e) => e.table === 'journal_lines').reduce((s, e) => s + Number(e.row.base_minor), 0);
  }
}
