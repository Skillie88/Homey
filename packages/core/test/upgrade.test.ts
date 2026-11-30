/**
 * An update keeps everything an owner has. Each fixture in test/fixtures is a database made by a
 * released version with its own functions (make-fixture.ts), with the figures that version showed
 * and a backup file it wrote. This test opens it with the current code, as the updated app does.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as api from '../src';
import {
  type Ctx,
  Db,
  DomainError,
  MIGRATIONS,
  SCHEMA_VERSION,
  TABLES,
  TABLE_BY_NAME,
  acct,
  addExtraItem,
  bookingProfit,
  changeExpenseTax,
  correctSale,
  dashboard,
  exportBackup,
  extrasMenu,
  forecast,
  getFolio,
  getSale,
  groupProducts,
  importBackup,
  journal,
  listBookings,
  listExpenses,
  listTaxes,
  openSession,
  opportunities,
  profitBy,
  recordExpense,
  sellBasket,
  setInputTax,
  setStayUsage,
  setUtilityContract,
  stableId,
  stayUsage,
  taxSetup,
  taxSummary,
  taxesOwed,
  takePayment,
  toXlsx,
  trialBalance,
  updateExtraItem,
  utilityContracts,
  utilityShares,
  verifyLedger,
} from '../src';
import { nodeDriver, nodeRandom, openNodeDb } from '../src/drivers/node';
import { FIXTURE_NOW, FIXTURE_PASSPHRASE, type Facts, asStored, columnsOf, computeFacts, hashRows, rowsOf } from './fixtures/facts';

/** Every released version with a fixture. Add each new release (see make-fixture.ts). */
const RELEASED = ['v0.1.1', 'v0.1.2'] as const;
const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

/** Tables of the app that are not in TABLES (local only, never synced). */
const LOCAL_TABLES = ['meta', 'sequences', 'sync_outbox', 'sqlite_sequence'];

const facts = (v: string): Facts => JSON.parse(readFileSync(join(DIR, `${v}.facts.json`), 'utf8')) as Facts;

/** The released database as it is on the phone before the update: not opened by the current code yet. */
function released(v: string): Db {
  const driver = nodeDriver();
  driver.exec(readFileSync(join(DIR, `${v}.sql`), 'utf8'));
  return new Db(driver);
}

function session(db: Db, at: { now: Date }): Ctx {
  const ctx = openSession(db, { random: nodeRandom, clock: () => at.now, tzOffsetMin: 330 });
  if (!ctx) throw new Error('no session in the fixture');
  return ctx;
}

/** Per-stay profit since schema 4 also divides electricity and water (utilities.ts): only these fields may differ. */
const PER_STAY_CHANGES = ['contribution', 'fixedShare', 'profit', 'costs', 'utilities'];
const withoutPerStayChanges = (rows: unknown): unknown =>
  (rows as Array<Record<string, unknown>>).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !PER_STAY_CHANGES.includes(k))));
const byKey = (rows: unknown, key: string): Record<string, unknown> =>
  Object.fromEntries((rows as Array<Record<string, unknown>>).map((r) => [String(r[key]), r]));

const omit = (x: unknown, keys: string[]): Record<string, unknown> => Object.fromEntries(Object.entries(x as object).filter(([k]) => !keys.includes(k)));

/**
 * The books and every figure except the cost of extras (see expectSameExtrasCost), old against new;
 * `now` is what the current code computes. New fields may be added, no old field may change.
 */
function expectSameFigures(old: Facts, now: Facts, opts: { restored?: boolean } = {}): void {
  const same = [
    'ledger',
    'trialBalance',
    'months',
    'profitAndLoss',
    'profitAndLossAll',
    'cashSummary',
    'monthSummary',
    'channelPerformance',
    'balanceSheet',
    'moneyBalances',
    'openBills',
    'unpaidExpenses',
    'platformOpen',
    'inventory',
    'today_overview',
    'forecast',
    'receipts',
    'sequences',
  ] as const;
  for (const k of same) expect.soft(now[k], k).toMatchObject(old[k] as object);
  // A version that already had electricity and water, the estimated cost per sale and the walk-in sales
  // (schema 4, v0.1.2) computed every one of these figures itself: nothing may differ, nothing is left out.
  if ('sales' in old) {
    expectSameSales(old, now, opts.restored === true);
    for (const k of ['taxSummary', 'taxesOwed', 'utilityContracts', 'utilityShares', 'dashboard', 'profitBy', 'bookingProfit', 'extrasPerformance'] as const) {
      expect.soft(now[k], k).toEqual(old[k]);
    }
    return;
  }
  expect.soft(omit(now.dashboard, ['extras']), 'dashboard').toMatchObject(omit(old.dashboard, ['extras']));
  const pb = now.profitBy as Record<string, { rows: unknown[]; total: Record<string, unknown> }>;
  const opb = old.profitBy as Record<string, { rows: unknown[]; total: Record<string, unknown> }>;
  expect.soft(pb.month, 'profitBy month').toMatchObject(opb.month);
  for (const by of ['guest', 'room']) {
    expect.soft(byKey(withoutPerStayChanges(pb[by].rows), 'id'), `profitBy ${by}`).toMatchObject(byKey(withoutPerStayChanges(opb[by].rows), 'id'));
    expect.soft(pb[by].total.revenue, `profitBy ${by} revenue`).toBe(opb[by].total.revenue);
  }
  for (const m of old.months) {
    const strip = (rows: unknown) => (withoutPerStayChanges(rows) as unknown[]).map((r) => omit(r, ['extrasCost']));
    expect.soft(byKey(strip(now.bookingProfit[m]), 'bookingId'), `bookingProfit ${m}`).toMatchObject(byKey(strip(old.bookingProfit[m]), 'bookingId'));
  }
}

/**
 * Walk-in sales made by v0.1.2, old against new. Two intended differences, both in what is shown and
 * neither in the books: a changed sale shows the time of the sale it replaced (CHANGED_SALE_KEEPS_TIME,
 * "a changed sale keeps its time"), and every sale has a `rounding` field, which is 0 for these: what
 * was booked as a tip stays a tip (the rounding rule of 30 November 2026 only applies to new payments).
 * After a restore the lines of one basket come back in another order (they share one instant and are
 * listed by row number, which a restore renumbers), so then the lines are compared by id.
 */
const CHANGED_SALE_KEEPS_TIME: Record<string, Record<string, string>> = { 'v0.1.2': { '2026-11-27T06:12:00.000Z': '11:41' } };
function expectSameSales(old: Facts, now: Facts, restored: boolean): void {
  type Sale = { createdAt: string; time: string; rounding?: number; lines: Array<{ id: string }> };
  const version = old.version as keyof typeof CHANGED_SALE_KEEPS_TIME;
  const norm = (sales: Record<string, unknown> | undefined, is: 'old' | 'now') =>
    Object.fromEntries(
      Object.entries(sales ?? {}).map(([day, list]) => [
        day,
        (list as Sale[]).map((s) => {
          const { rounding, ...rest } = s;
          if (is === 'now') expect.soft(rounding, `sale ${s.createdAt} rounding`).toBe(0);
          return { ...rest, time: (is === 'old' && CHANGED_SALE_KEEPS_TIME[version]?.[s.createdAt]) || s.time, lines: restored ? [...s.lines].sort((a, b) => a.id.localeCompare(b.id)) : s.lines };
        }),
      ]),
    );
  expect.soft(norm(now.sales, 'now'), 'sales').toEqual(norm(old.sales, 'old'));
}

/**
 * The cost of extras in the profit figures: the one figure that is meant to differ, accepted on
 * 29 November 2026. Since schema 3 the estimated cost of an extra counts per sale that took nothing
 * from stock. v0.1.1 dropped that cost for every earlier sale as soon as the product was linked to
 * stock, which made old profit look higher than it was. After the update those earlier sales carry
 * their estimated cost again: the cost can only go up, only for products linked to stock, and sales
 * and revenue stay as they were. The books are not touched (see the test above).
 */
function expectExtrasCostOnlyRestored(old: Facts, now: Facts, linked: string[], restoredMinor: number): void {
  type Row = { id: string; key: string; label: string; count: number; revenue: number; costs: number; profit: number };
  const rows = (f: Facts) => (f.profitBy as { extra: { rows: Row[] } }).extra.rows;
  let restored = 0;
  for (const was of rows(old)) {
    const is = rows(now).find((r) => r.id === was.id);
    expect(is, was.label).toBeDefined();
    expect.soft({ count: is!.count, revenue: is!.revenue }, was.label).toEqual({ count: was.count, revenue: was.revenue });
    expect.soft(is!.revenue - is!.costs, `${was.label} profit`).toBe(is!.profit);
    if (linked.includes(was.id)) expect.soft(is!.costs, `${was.label} costs`).toBeGreaterThanOrEqual(was.costs);
    else expect.soft(is!.costs, `${was.label} costs`).toBe(was.costs);
    restored += is!.costs - was.costs;
  }
  expect.soft(restored, 'estimated cost restored on sales made before the stock link').toBe(restoredMinor);
  for (const m of old.months) {
    const cost = (list: unknown) => new Map((list as Array<{ bookingId: string; extrasCost: number }>).map((r) => [r.bookingId, r.extrasCost]));
    const before = cost(old.bookingProfit[m]);
    for (const [bookingId, extrasCost] of cost(now.bookingProfit[m])) expect.soft(extrasCost, `${m} ${bookingId}`).toBeGreaterThanOrEqual(before.get(bookingId) ?? 0);
  }
}

/**
 * What the update puts back, per released version. v0.1.1: water and beer were sold for weeks and
 * linked to stock later, LKR 34,080.00 of estimated cost. v0.1.2 already counts the estimated cost
 * per sale, so nothing is restored for it: its figures must come out the same.
 */
const EXTRAS_COST_RESTORED: Record<(typeof RELEASED)[number], { linked: string[]; restoredMinor: number }> = {
  'v0.1.1': { linked: ['water', 'beer'], restoredMinor: 3_408_000 },
  'v0.1.2': { linked: [], restoredMinor: 0 },
};

describe.each(RELEASED)('upgrade from %s', (version) => {
  const old = facts(version);

  it('the fixture is the database that version made', () => {
    const db = released(version);
    expect(columnsOf(db)).toEqual(old.columns);
    for (const [table, cols] of Object.entries(old.columns)) expect(hashRows(rowsOf(db, table, cols)), table).toBe(old.rowHashes[table]);
  });

  it('the current code still has every table and column of that version', () => {
    for (const [table, cols] of Object.entries(old.columns)) {
      if (LOCAL_TABLES.includes(table)) continue;
      expect(TABLE_BY_NAME[table], `table ${table}`).toBeDefined();
      for (const c of cols) expect(Object.keys(TABLE_BY_NAME[table].cols), `${table}.${c}`).toContain(c);
    }
  });

  it('keeps every row in every column, adds the new columns empty', () => {
    const db = released(version);
    const before = Object.fromEntries(Object.entries(old.columns).map(([t, cols]) => [t, rowsOf(db, t, cols)]));
    db.migrate();
    const after = columnsOf(db);
    for (const [table, cols] of Object.entries(old.columns)) {
      expect(after[table], `columns of ${table}`).toEqual(expect.arrayContaining(cols));
      const rows = rowsOf(db, table, cols);
      if (table === 'meta') {
        const ver = (rs: typeof rows) => rs.filter((r) => r.key !== 'schema_version');
        expect(ver(rows)).toEqual(ver(before.meta));
        expect(rows.find((r) => r.key === 'schema_version')?.value).toBe(String(SCHEMA_VERSION));
      } else {
        expect(rows, table).toEqual(before[table]);
      }
      for (const c of after[table].filter((x) => !cols.includes(x))) {
        expect(db.scalar<number>(`SELECT COUNT(*) FROM ${table} WHERE ${c} IS NOT NULL`, [], 0), `${table}.${c} is new and empty`).toBe(0);
      }
    }
    // Every column of the current schema exists, on old tables and new ones.
    for (const def of TABLES) expect(after[def.name], def.name).toEqual(expect.arrayContaining(Object.keys(def.cols)));
  });

  it('shows the same figures after the update', () => {
    const db = released(version);
    db.migrate();
    const ctx = session(db, { now: new Date(FIXTURE_NOW) });
    const now = asStored(computeFacts(api, ctx, 'current'));
    expectSameFigures(old, now);
    const property = now.property as Record<string, unknown>;
    expect(property).toMatchObject(old.property);
    for (const c of Object.keys(property).filter((k) => !(k in old.property))) expect(property[c], `property.${c}`).toBeNull();
    expect(now.meta.filter((r) => r.key !== 'schema_version')).toEqual(old.meta.filter((r) => r.key !== 'schema_version'));
  });

  it('only puts back the estimated cost of extras sold before their stock link', () => {
    const db = released(version);
    db.migrate();
    const now = asStored(computeFacts(api, session(db, { now: new Date(FIXTURE_NOW) }), 'current'));
    const pin = EXTRAS_COST_RESTORED[version];
    const linked = pin.linked.map((key) => stableId(String(old.property.id), 'extra', key));
    expectExtrasCostOnlyRestored(old, now, linked, pin.restoredMinor);
  });

  it('opening it a second time changes nothing', () => {
    const db = released(version);
    db.migrate();
    const snapshot = () => {
      const cols = columnsOf(db);
      return {
        cols,
        rows: Object.fromEntries(Object.entries(cols).map(([t, c]) => [t, hashRows(rowsOf(db, t, c))])),
        objects: db.all("SELECT type, name, sql FROM sqlite_master ORDER BY type, name"),
      };
    };
    const first = snapshot();
    db.migrate();
    expect(snapshot()).toEqual(first);
  });

  it('restoring its backup file gives the same books', () => {
    const db = openNodeDb();
    const header = importBackup(db, new Uint8Array(readFileSync(join(DIR, `${version}.hbk`))), FIXTURE_PASSPHRASE);
    expect(header.schemaVersion).toBe(Number(old.meta.find((r) => r.key === 'schema_version')?.value));
    const ctx = session(db, { now: new Date(FIXTURE_NOW) });
    for (const def of TABLES) {
      expect(hashRows(rowsOf(db, def.name, old.columns[def.name])), def.name).toBe(old.rowHashes[def.name]);
    }
    const now = asStored(computeFacts(api, ctx, 'current'));
    expectSameFigures(old, now, { restored: true });
    expect(now.property).toMatchObject(old.property);
    // A backup carries the identity of the property, user and device, the app language and the notice.
    const travels = ['property_id', 'user_id', 'device_id', 'ui_language', 'notice_ack_at'];
    expect(now.meta.filter((r) => travels.includes(String(r.key)))).toEqual(old.meta.filter((r) => travels.includes(String(r.key))));
    // Intended since v0.1.2: the restored file counts as a backup of the day it was made (the reminder counts from it).
    expect(now.meta.find((r) => r.key === 'last_backup_at')?.value).toBe(header.createdAt);
  });

  it('the current functions work on the upgraded books', () => {
    const db = released(version);
    db.migrate();
    const at = { now: new Date('2026-11-29T05:00:00Z') };
    const ctx = session(db, at);
    api.restoreSyncState(db);
    const extra = (key: string) => stableId(ctx.propertyId, 'extra', key);
    const inHouse = listBookings(ctx, { status: ['checked_in'] });
    expect(inHouse.length).toBeGreaterThan(0);

    // Products and groups.
    const menu = extrasMenu(ctx);
    expect(menu.length).toBeGreaterThan(5);
    // Since schema 4 (v0.1.2) the fixture holds a group, tax on purchases and electricity and water as that version made them.
    const since012 = Number(old.meta.find((r) => r.key === 'schema_version')?.value) >= 4;
    expect(menu.some((x) => x.is_group === 1), 'groups only where that version made one').toBe(since012);
    const group = addExtraItem(ctx, { name: 'Drinks', icon: 'soft_drink', priceMinor: 0, isGroup: true });
    updateExtraItem(ctx, extra('water'), { parent_id: group });
    expect(groupProducts(ctx, group).map((x) => x.id)).toEqual([extra('water')]);
    expect(extrasMenu(ctx).some((x) => x.id === group)).toBe(true);

    // A walk-in buys and the sale is corrected.
    const sale = sellBasket(ctx, { lines: [{ extraItemId: extra('water'), qty: 2 }, { extraItemId: extra('beer'), qty: 1 }], tenders: [{ amountMinor: 200_000, currency: 'LKR', method: 'cash' }] });
    const fixed = correctSale(ctx, sale.saleId, { lines: [{ extraItemId: extra('water'), qty: 1 }, { extraItemId: extra('soft_drink'), qty: 1 }], reason: 'One water less' });
    expect(getSale(ctx, fixed).lines.length).toBe(2);
    // Intended since v0.1.2: less than one cent of the foreign money paid above the basket is an exchange difference, not a tip.
    const dollars = sellBasket(ctx, { lines: [{ extraItemId: extra('water'), qty: 1 }], tenders: [{ amountMinor: 65, currency: 'USD', method: 'cash' }], rates: { USD: 300_000_000 } });
    expect(dollars).toMatchObject({ tip: 0, rounding: 30 });

    // A guest in the house pays with a tip.
    const stay = inHouse[0];
    const due = getFolio(ctx, stay.id).balances.filter((b) => b.currency === 'LKR' && b.txn > 0)[0]?.txn ?? 0;
    takePayment(ctx, { bookingId: stay.id, tenders: [{ amountMinor: due + 50_000, currency: 'LKR', method: 'cash' }], overpaidAsTip: true });

    // Taxes, also the tax on purchases on a bill made by the old version (tax_minor NULL).
    expect(listTaxes(ctx).length).toBeGreaterThan(0);
    expect(taxSetup(ctx).inputTax).toBe(since012);
    if (!since012) setInputTax(ctx, true);
    const oldBill = listExpenses(ctx).find((e) => e.status === 'posted' && e.tax_minor === null && e.currency === 'LKR' && e.created_at < '2026-11-28');
    expect(oldBill).toBeDefined();
    changeExpenseTax(ctx, oldBill!.id, 1_000);
    recordExpense(ctx, { accountId: acct(ctx, 'exp_repairs'), amountMinor: 118_000, taxMinor: 18_000, paid: 'cash' });
    expect(taxSummary(ctx, '2026-11-01', '2026-11-30').show).toBe(true);
    expect(Number.isInteger(taxesOwed(ctx))).toBe(true);

    // Electricity and water: no contract and no usage until the owner enters them.
    expect(utilityContracts(ctx)).toEqual(
      since012
        ? { electricity: { fixedMinor: 250_000, unitMinor: 6_500 }, water: { fixedMinor: 80_000, unitMinor: 12_000 } }
        : { electricity: { fixedMinor: null, unitMinor: null }, water: { fixedMinor: null, unitMinor: null } },
    );
    expect(stayUsage(ctx, stay.id)).toEqual(since012 ? { electricityMilli: 20_000, waterMilli: null } : { electricityMilli: null, waterMilli: null });
    expect(utilityShares(ctx, '2026-11-01', '2026-11-30').size).toBeGreaterThan(0);
    setUtilityContract(ctx, 'electricity', { fixedMinor: 100_000, unitMinor: 6_000 });
    setStayUsage(ctx, stay.id, { electricityMilli: 42_500 });
    expect(stayUsage(ctx, stay.id).electricityMilli).toBe(42_500);
    const october = listBookings(ctx).find((b) => b.check_in < '2026-10-31' && b.status === 'checked_out');
    expect(() => setStayUsage(ctx, october!.id, { waterMilli: 1_000 })).toThrow(/locked/);

    // Credit notes made by the released version (whole receipts then) still show as they were made,
    // and a stay whose newest document is one of them can be put back and receipted again.
    const notes = ctx.db.all<api.ReceiptRow>("SELECT * FROM receipts WHERE kind = 'credit_note' AND booking_id IS NOT NULL");
    expect(notes.length).toBeGreaterThan(0);
    for (const n of notes) {
      expect(api.verifyReceipt(n)).toBe(true);
      const p = JSON.parse(n.payload_json) as api.ReceiptPayload;
      expect(api.renderReceiptText(p)).toContain(p.originalNumber!);
      expect(p.totals.every((x) => x.total < 0)).toBe(true);
      expect(api.creditableLines(ctx, n.original_receipt_id!).some((l) => p.creditedLineIds?.includes(l.id))).toBe(false);
      const correction = api.bookingCorrection(ctx, n.booking_id!);
      if (correction) expect(correction.originalNumber).toBe(p.originalNumber);
    }

    // Reports, forecast, export.
    expect(bookingProfit(ctx, '2026-11').length).toBeGreaterThan(0);
    for (const by of ['guest', 'room', 'extra', 'month'] as const) expect(profitBy(ctx, '2026-10-01', '2026-11-29', by).rows.length).toBeGreaterThan(0);
    expect(dashboard(ctx).tax.show).toBe(true);
    expect(forecast(ctx, 3).months.length).toBeGreaterThanOrEqual(3);
    opportunities(ctx);
    const entries = journal(ctx, { from: '2026-10-01', to: '2026-11-29', limit: 10_000 });
    expect(entries.length).toBeGreaterThan(400);
    const xlsx = toXlsx([{ name: 'Journal', rows: [['Date', 'Memo'], ...entries.map((e) => [e.date, e.memo ?? ''])] }]);
    expect(xlsx.length).toBeGreaterThan(1000);

    const check = verifyLedger(ctx);
    expect(check).toMatchObject({ ok: true, total: 0, unbalancedEntries: [], lkrMismatches: 0 });

    // A new backup of the upgraded books restores to the same books.
    const bytes = exportBackup(db, { passphrase: FIXTURE_PASSPHRASE, random: nodeRandom, now: at.now.toISOString(), logN: 10 });
    const copy = openNodeDb();
    importBackup(copy, bytes, FIXTURE_PASSPHRASE);
    for (const def of TABLES) {
      const cols = Object.keys(def.cols);
      expect(hashRows(rowsOf(copy, def.name, cols)), def.name).toBe(hashRows(rowsOf(db, def.name, cols)));
    }
    expect(trialBalance(session(copy, at))).toEqual(trialBalance(ctx));
  });
  it('a booking made by that version (no price per night) posts, changes its stay and reports as before', () => {
    const db = released(version);
    db.migrate();
    const at = { now: new Date('2026-11-29T05:00:00Z') };
    const ctx = session(db, at);
    api.restoreSyncState(db);
    expect(db.scalar<number>('SELECT COUNT(*) FROM bookings WHERE night_rates IS NOT NULL', [], 0)).toBe(0);
    for (const b of listBookings(ctx)) {
      expect(api.nightRatesOf(b), b.id).toBeNull();
      expect(api.stayRates(b).every((r) => r === b.rate_minor), b.id).toBe(true);
      expect(api.commissionTotal(b)).toBe(b.commission_minor ?? api.bps(b.rate_minor * api.diffDays(b.check_in, b.check_out), b.commission_bps));
    }
    // In the house: one night longer is one more night at the booking's one price, whatever the calendar says.
    const stay = listBookings(ctx, { status: ['checked_in'] }).find((b) => b.check_out > '2026-11-29')!;
    expect(stay).toBeDefined();
    api.addSeasonalRate(ctx, { name: 'High', startDate: '2026-11-01', endDate: '2027-03-31', rateMinor: stay.rate_minor + 500_000, currency: stay.currency });
    const out = api.addDays(stay.check_out, 1);
    api.changeStay(ctx, stay.id, { checkOut: out, reason: 'One night more' });
    const after = api.getBooking(ctx, stay.id);
    expect(after).toMatchObject({ rate_minor: stay.rate_minor, night_rates: null, check_out: out });
    const lines = getFolio(ctx, stay.id).lines.filter((l) => l.kind === 'night' && !l.voided);
    expect(lines.length).toBe(api.diffDays(stay.check_in, out));
    expect(lines.every((l) => l.unit_price_minor === stay.rate_minor)).toBe(true);
    // A confirmed one checks in at its one price.
    const waiting = listBookings(ctx, { status: ['confirmed'] })[0];
    if (waiting) {
      api.checkIn(ctx, waiting.id, { rateE6: waiting.currency === 'LKR' ? undefined : 300_000_000 });
      expect(getFolio(ctx, waiting.id).lines.filter((l) => l.kind === 'night').every((l) => l.unit_price_minor === waiting.rate_minor)).toBe(true);
    }
    expect(verifyLedger(ctx)).toMatchObject({ ok: true, total: 0, unbalancedEntries: [], lkrMismatches: 0 });
  });
});

describe('upgrade hazards', () => {
  const v = RELEASED[RELEASED.length - 1];
  const snapshot = (db: Db) => {
    const cols = columnsOf(db);
    return {
      cols,
      rows: Object.fromEntries(Object.entries(cols).map(([t, c]) => [t, hashRows(rowsOf(db, t, c))])),
      objects: db.all('SELECT type, name, sql FROM sqlite_master ORDER BY type, name'),
    };
  };

  it('every released migration step only adds columns that exist in the schema', () => {
    for (const step of MIGRATIONS) for (const [table, column] of step.addColumns) expect(TABLE_BY_NAME[table]?.cols[column], `${table}.${column}`).toMatch(/\?$/);
  });

  it('an index on a column that the upgrade adds does not stop the upgrade', () => {
    // The next schema may well index a new column (say extra_items.parent_id). The index must be made
    // after the column, or every owner with an older database is locked out of the app.
    const def = TABLE_BY_NAME.extra_items;
    const before = def.indexes;
    def.indexes = [...(before ?? []), ['parent_id']];
    try {
      const db = released(v);
      db.migrate();
      expect(db.all("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_extra_items_parent_id'")).toHaveLength(1);
      expect(db.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
    } finally {
      def.indexes = before;
    }
  });

  it('an upgrade that fails leaves the database as the released version left it', () => {
    const db = released(v);
    const first = snapshot(db);
    MIGRATIONS.push({ version: SCHEMA_VERSION, addColumns: [['property', 'no_such_column']] });
    try {
      expect(() => db.migrate()).toThrow(/Unknown column/);
    } finally {
      MIGRATIONS.pop();
    }
    expect(snapshot(db)).toEqual(first);
    // And it opens fine once the app is right again.
    db.migrate();
    expect(db.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
  });

  it('a database from a newer app is refused with its own message and left as it is', () => {
    const db = released(v);
    db.migrate();
    db.run("UPDATE meta SET value = ? WHERE key = 'schema_version'", [String(SCHEMA_VERSION + 1)]);
    db.driver.exec('ALTER TABLE property ADD COLUMN from_a_newer_app TEXT');
    db.run("UPDATE property SET from_a_newer_app = 'kept'");
    const first = snapshot(db);
    let error: unknown;
    try {
      db.migrate();
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe('database_newer_than_app');
    expect((error as DomainError).message).toMatch(/newer version/);
    expect(snapshot(db)).toEqual(first);
  });
});
