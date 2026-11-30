/**
 * The figures an owner sees, computed through the public functions of one version of @homey/core.
 * `api` is that version's module (`src/index.ts`), so the same calls run on the released code (when
 * the fixture is made) and on the current code (in upgrade.test.ts). No import from src here: this
 * file must not tie itself to one version.
 */
import { createHash } from 'node:crypto';

/** Passphrase of the fixtures' backup files. */
export const FIXTURE_PASSPHRASE = 'upgrade-fixture-passphrase';
/** "Now" of the fixtures: the day v0.1.0 and v0.1.1 were released, 15:30 in Sri Lanka. */
export const FIXTURE_NOW = '2026-11-28T10:00:00.000Z';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Api = any;
type Row = Record<string, string | number | null>;
interface DbLike {
  all<T = Row>(sql: string, params?: Array<string | number | null>): T[];
}
interface CtxLike {
  db: DbLike;
  propertyId: string;
  today(): string;
}

/** Tables and columns as SQLite has them: the shape of the database this version made. */
export function columnsOf(db: DbLike): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  for (const t of tables) out[t.name] = db.all<{ name: string }>(`PRAGMA table_info(${t.name})`).map((c) => c.name);
  return out;
}

/** Every row of `table`, only the given columns, in a fixed order. */
export function rowsOf(db: DbLike, table: string, columns: string[]): Row[] {
  const order = columns.includes('id') ? 'id' : columns.includes('key') ? 'key' : columns.includes('name') ? 'name' : columns.includes('seq') ? 'seq' : 'rowid';
  return db.all<Row>(`SELECT ${columns.join(', ')} FROM ${table} ORDER BY ${order}`);
}

export function hashRows(rows: Row[]): string {
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

/** Months from the first journal entry to today's month. */
function monthsWithData(ctx: CtxLike): string[] {
  const first = ctx.db.all<{ d: string | null }>('SELECT MIN(entry_date) AS d FROM journal_entries')[0]?.d;
  if (!first) return [];
  const last = ctx.today().slice(0, 7);
  const out: string[] = [];
  for (let m = first.slice(0, 7); m <= last; ) {
    out.push(m);
    const [y, mo] = m.split('-').map(Number);
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  }
  return out;
}

const monthEnd = (m: string): string => {
  const [y, mo] = m.split('-').map(Number);
  return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`;
};

export interface Facts {
  version: string;
  today: string;
  columns: Record<string, string[]>;
  rowCounts: Record<string, number>;
  /** sha256 of every row in the columns this version had, per table. */
  rowHashes: Record<string, string>;
  property: Row;
  meta: Row[];
  sequences: Row[];
  ledger: unknown;
  trialBalance: unknown;
  months: string[];
  profitAndLoss: Record<string, unknown>;
  profitAndLossAll: unknown;
  cashSummary: Record<string, unknown>;
  monthSummary: Record<string, unknown>;
  extrasPerformance: Record<string, unknown>;
  channelPerformance: Record<string, unknown>;
  bookingProfit: Record<string, unknown>;
  profitBy: Record<string, unknown>;
  balanceSheet: unknown;
  moneyBalances: unknown;
  openBills: unknown;
  unpaidExpenses: unknown;
  platformOpen: unknown;
  inventory: unknown;
  today_overview: unknown;
  dashboard: unknown;
  forecast: unknown;
  receipts: unknown;
  /** Since schema 4 (v0.1.2); absent in the facts of older versions. */
  sales?: Record<string, unknown>;
  taxSummary?: Record<string, unknown>;
  taxesOwed?: unknown;
  utilityContracts?: unknown;
  utilityShares?: Record<string, unknown>;
}

/** The days from the first journal entry to today, for figures that are asked per day. */
function daysWithData(ctx: CtxLike): string[] {
  const first = ctx.db.all<{ d: string | null }>('SELECT MIN(entry_date) AS d FROM journal_entries')[0]?.d;
  const out: string[] = [];
  if (!first) return out;
  for (let d = first; d <= ctx.today(); d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) out.push(d);
  return out;
}

export function computeFacts(api: Api, ctx: CtxLike, version: string): Facts {
  const db = ctx.db;
  const columns = columnsOf(db);
  const rowCounts: Record<string, number> = {};
  const rowHashes: Record<string, string> = {};
  for (const [table, cols] of Object.entries(columns)) {
    const rows = rowsOf(db, table, cols);
    rowCounts[table] = rows.length;
    rowHashes[table] = hashRows(rows);
  }
  const months = monthsWithData(ctx);
  const first = `${months[0]}-01`;
  const today = ctx.today();
  const per = <T>(fn: (from: string, to: string, m: string) => T): Record<string, T> =>
    Object.fromEntries(months.map((m) => [m, fn(`${m}-01`, monthEnd(m), m)]));
  const inHouse = api.listBookings(ctx, { status: ['checked_in'] }) as Array<{ id: string }>;
  const channels = api.listChannels(ctx) as Array<{ id: string; key: string; default_payment_model: string }>;
  // Only the versions that have these functions (v0.1.2 and later) report them.
  const since4: Partial<Facts> = typeof api.listSales !== 'function' ? {} : {
    sales: Object.fromEntries(daysWithData(ctx).map((d) => [d, api.listSales(ctx, d)]).filter(([, s]) => (s as unknown[]).length > 0)),
    taxSummary: per((from, to) => api.taxSummary(ctx, from, to)),
    taxesOwed: api.taxesOwed(ctx),
    utilityContracts: api.utilityContracts(ctx),
    utilityShares: per((from, to) => Object.fromEntries(api.utilityShares(ctx, from, to) as Map<string, unknown>)),
  };
  return {
    ...since4,
    version,
    today,
    columns,
    rowCounts,
    rowHashes,
    property: db.all<Row>('SELECT * FROM property')[0],
    meta: db.all<Row>('SELECT key, value FROM meta ORDER BY key'),
    sequences: db.all<Row>('SELECT name, next_value FROM sequences ORDER BY name'),
    ledger: api.verifyLedger(ctx),
    trialBalance: api.trialBalance(ctx),
    months,
    profitAndLoss: per((from, to) => api.profitAndLoss(ctx, from, to)),
    profitAndLossAll: api.profitAndLoss(ctx, first, today),
    cashSummary: per((from, to) => api.cashSummary(ctx, from, to)),
    monthSummary: per((_f, _t, m) => api.monthSummary(ctx, m)),
    extrasPerformance: per((from, to) => api.extrasPerformance(ctx, from, to)),
    channelPerformance: per((from, to) => api.channelPerformance(ctx, from, to)),
    bookingProfit: per((_f, _t, m) => api.bookingProfit(ctx, m)),
    profitBy: Object.fromEntries((['guest', 'room', 'extra', 'month'] as const).map((by) => [by, api.profitBy(ctx, first, today, by)])),
    balanceSheet: api.balanceSheet(ctx, today),
    moneyBalances: api.moneyBalances(ctx),
    openBills: inHouse.map((b) => {
      const f = api.getFolio(ctx, b.id);
      return { bookingId: b.id, lines: f.lines.length, balances: f.balances, deposits: f.deposits };
    }),
    unpaidExpenses: api.listExpenses(ctx, { unpaidOnly: true }),
    platformOpen: Object.fromEntries(channels.filter((c) => c.default_payment_model === 'platform_collects').map((c) => [c.key, api.platformOpenItems(ctx, c.id)])),
    inventory: api.listInventory(ctx),
    today_overview: api.todayOverview(ctx),
    dashboard: api.dashboard(ctx, today.slice(0, 7)),
    forecast: api.forecast(ctx, 3),
    receipts: (api.listReceipts(ctx, { limit: 10_000 }) as Array<{ id: string; payload_json: string; sha256: string }>).map((r) => ({
      id: r.id,
      sha256: r.sha256,
      valid: api.verifyReceipt(r),
    })),
  };
}

/** JSON as it is stored: what a fact looks like after a round trip through the fixture file. */
export const asStored = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
