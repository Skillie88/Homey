import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type Ctx,
  type Db,
  type PulledRow,
  type SyncRow,
  type SyncTransport,
  TABLES,
  acct,
  buildLicencePayload,
  addExtra,
  addExtraItem,
  addGuest,
  addUser,
  checkIn,
  checkOut,
  createBooking,
  enableSync,
  extrasMenu,
  getFolio,
  issueReceipt,
  joinProperty,
  pendingCount,
  recordExpense,
  setPassport,
  setUtilityContract,
  stockLevel,
  syncOnce,
  takePayment,
  trialBalance,
  updateExtraItem,
} from '../src';
import { nodeRandom, openNodeDb } from '../src/drivers/node';
import { expectBalanced, guest, stockWater, world } from './helpers';

/**
 * Acceptance test 8 against REAL Postgres: the same offline day on two devices, synced through the
 * sync_push / sync_pull functions of supabase/migrations.
 *
 * Skipped unless PG_TEST_URL points at a throwaway database the test may wipe, e.g.
 *   PG_TEST_URL=postgres://homey_test:homey_test@localhost:5432/homey_test npx vitest run test/pg-sync.test.ts
 * (see docs/07-cloud.md). The role must be a superuser: the test creates the Supabase stand-ins.
 */
const PG_URL = process.env.PG_TEST_URL;
const SUPABASE = resolve(__dirname, '../../../supabase');

function psql(sql: string, opts: { file?: string } = {}): string {
  try {
    return execFileSync('psql', [PG_URL!, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', ...(opts.file ? ['-f', opts.file] : [])], {
      input: opts.file ? undefined : sql,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024 * 1024,
    }).trim();
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    throw new Error((err.stderr || err.message).trim());
  }
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;
const dollar = (s: string) => {
  const tag = `$j${randomUUID().replace(/-/g, '')}$`;
  return `${tag}${s}${tag}`;
};

/** Run SQL the way PostgREST would for a signed-in user: JWT subject set, role "authenticated". */
function asUser(userId: string, sql: string): string {
  return psql(`set request.jwt.claim.sub = ${lit(userId)};\nset role authenticated;\n${sql};`);
}
const asService = (sql: string) => psql(`set role service_role;\n${sql};`);
const textArray = (items: string[]) => `array[${items.map(lit).join(', ')}]::text[]`;

class PgTransport implements SyncTransport {
  /** Test hooks simulating a dropped connection. */
  loseResponseOnce = false;
  cutAfterRows: number | null = null;
  pushes = 0;

  constructor(private readonly userId: string) {}

  private pushNow(propertyId: string, deviceId: string, rows: SyncRow[]): { accepted: number } {
    this.pushes++;
    return JSON.parse(asUser(this.userId, `select public.sync_push(${lit(propertyId)}, ${lit(deviceId)}, ${dollar(JSON.stringify(rows))}::jsonb)`));
  }

  async push(propertyId: string, deviceId: string, rows: SyncRow[]): Promise<{ accepted: number }> {
    if (this.cutAfterRows !== null) {
      // The connection dies mid-upload: only part of the batch reaches the server.
      const part = rows.slice(0, this.cutAfterRows);
      this.cutAfterRows = null;
      this.pushNow(propertyId, deviceId, part);
      throw new Error('connection lost');
    }
    const result = this.pushNow(propertyId, deviceId, rows);
    if (this.loseResponseOnce) {
      // The server committed, but the answer never arrived.
      this.loseResponseOnce = false;
      throw new Error('connection lost');
    }
    return result;
  }

  async pull(propertyId: string, deviceId: string, since: number, limit: number): Promise<{ rows: PulledRow[]; cursor: number; more: boolean }> {
    return JSON.parse(asUser(this.userId, `select public.sync_pull(${lit(propertyId)}, ${lit(deviceId)}, ${since}, ${limit})`));
  }
}

function counts(db: Db): Record<string, number> {
  return Object.fromEntries(TABLES.map((d) => [d.name, db.scalar<number>(`SELECT COUNT(*) FROM ${d.name}`, [], 0)]));
}
function serverCounts(propertyId: string): Record<string, number> {
  const sql = TABLES.map((d) => `select ${lit(d.name)} || '=' || count(*) from public.${d.name} where property_id = ${lit(propertyId)}`).join(' union all ');
  return Object.fromEntries(
    psql(sql)
      .split('\n')
      .map((l) => l.split('='))
      .map(([k, v]) => [k, Number(v)]),
  );
}
const fingerprint = (ctx: Ctx) => JSON.stringify(trialBalance(ctx).rows.map((r) => [r.code, r.balance]));
const maxSeq = (propertyId: string) =>
  Number(psql(`select coalesce(max(m), 0) from (${TABLES.map((d) => `select max(server_seq) m from public.${d.name} where property_id = ${lit(propertyId)}`).join(' union all ')}) s`));

function pullAll(transport: SyncTransport, propertyId: string): Promise<PulledRow[]> {
  return (async () => {
    const out: PulledRow[] = [];
    let since = 0;
    for (;;) {
      const page = await transport.pull(propertyId, 'probe', since, 500);
      out.push(...page.rows);
      since = page.cursor;
      if (!page.more) return out;
    }
  })();
}

describe.skipIf(!PG_URL)('acceptance 8 against Postgres (sync_push / sync_pull)', () => {
  const owner = randomUUID();
  const manager = randomUUID();
  const staff = randomUUID();
  const stranger = randomUUID();

  beforeAll(() => {
    psql('drop schema if exists public cascade; drop schema if exists private cascade; drop schema if exists auth cascade; drop schema if exists storage cascade; create schema public;');
    for (const f of ['tests/00_stubs.sql', 'migrations/0001_schema.sql', 'migrations/0002_cloud.sql', 'migrations/0003_rls.sql', 'migrations/0004_sync.sql', 'migrations/0005_storage.sql', 'migrations/0006_rates.sql', 'migrations/0007_calendar_links.sql', 'migrations/0008_sites.sql', 'migrations/0009_simple_taxes.sql', 'migrations/0010_sites_free.sql', 'migrations/0011_product_groups.sql', 'migrations/0012_utilities.sql', 'migrations/0013_sync_keep_unsent.sql', 'migrations/0014_sites_premium.sql', 'migrations/0015_daily_backup.sql', 'migrations/0016_accounts.sql', 'migrations/0017_cloud_payments.sql', 'migrations/0019_night_rates.sql']) {
      psql('', { file: resolve(SUPABASE, f) });
    }
    psql(
      `insert into auth.users (id, email) values (${lit(owner)}, 'owner@example.test'), (${lit(manager)}, 'kumari@example.test'), (${lit(staff)}, 'staff@example.test'), (${lit(stranger)}, 'stranger@example.test')`,
    );
  });

  it('a full offline day on two devices, then sync: nothing lost, nothing duplicated', async () => {
    // ---- Device A sets the property up, the owner signs in, subscribes and turns Cloud on.
    const a = world('2026-12-01');
    const P = a.ctx.propertyId;
    stockWater(a);
    // A group with a product that keeps stock by itself (schema 3 columns travel through sync).
    const softDrinks = addExtraItem(a.ctx, { name: 'Soft drinks', priceMinor: 0, isGroup: true });
    const cola = addExtraItem(a.ctx, { name: 'Cola', priceMinor: 30_000, estCostMinor: 18_000, parentId: softDrinks, openingStockMilli: 24_000 });
    const staffAppUser = addUser(a.ctx, { name: 'Kumari', role: 'manager' });
    const sharedGuest = guest(a, 'Shared Guest');
    setPassport(a.ctx, sharedGuest, { encrypted: 'ciphertext-of-passport', consent: true });
    const shared = createBooking(a.ctx, { guestId: sharedGuest, roomId: a.rooms.third, channelId: a.channel('direct'), checkIn: '2026-12-02', checkOut: '2026-12-05' });

    const ta = new PgTransport(owner);
    // Nobody can touch a property before it is claimed, and nobody can push without a subscription.
    await expect(ta.pull(P, a.ctx.deviceId, 0, 10)).rejects.toThrow(/not_a_member/);
    expect(JSON.parse(asUser(owner, `select public.claim_property(${lit(P)})`))).toEqual({ property_id: P, role: 'owner' });
    expect(() => asUser(stranger, `select public.claim_property(${lit(P)})`)).toThrow(/property_already_claimed/);
    enableSync(a.db);
    await expect(syncOnce(a.ctx, ta)).rejects.toThrow(/subscription_lapsed/);
    asService(`insert into public.subscriptions (property_id, stripe_customer_id, stripe_subscription_id, plan, status, current_period_end) values (${lit(P)}, 'cus_test', 'sub_test', 'cloud', 'active', now() + interval '30 days')`);
    expect(JSON.parse(asUser(owner, `select public.register_device(${lit(P)}, ${lit(a.ctx.deviceId)}, 'Owner phone', 'A')`))).toMatchObject({ series: 'A', created: true });
    await syncOnce(a.ctx, ta);
    expect(serverCounts(P)).toEqual(counts(a.db));

    // ---- Device B: the manager is invited, registers her phone (gets series B) and downloads everything.
    asUser(owner, `select public.add_member(${lit(P)}, 'kumari@example.test', 'manager', ${lit(staffAppUser)})`);
    asUser(owner, `select public.add_member(${lit(P)}, 'staff@example.test', 'staff', null)`);
    let nowB = new Date('2026-12-01T08:00:00Z');
    const dbB = openNodeDb();
    const deviceB = randomUUID();
    dbB.setMeta('device_id', deviceB);
    const reg = JSON.parse(asUser(manager, `select public.register_device(${lit(P)}, ${lit(deviceB)}, 'Reception', null)`));
    expect(reg).toEqual({ device_id: deviceB, series: 'B', created: true });
    expect(JSON.parse(asUser(manager, `select public.register_device(${lit(P)}, ${lit(deviceB)}, 'Reception', 'A')`))).toMatchObject({ series: 'B', created: false });
    const b = joinProperty(dbB, { random: nodeRandom, clock: () => nowB }, { propertyId: P, userId: staffAppUser, series: reg.series, deviceName: 'Reception' });
    const tb = new PgTransport(manager);
    enableSync(dbB);
    await syncOnce(b, tb);
    expect(counts(dbB).rooms).toBe(3);
    expect(fingerprint(b)).toBe(fingerprint(a.ctx));
    expect(extrasMenu(b, softDrinks).map((x) => x.name)).toEqual(['Cola']);

    // ---- Airplane mode: a full day of work on both devices.
    a.setDate('2026-12-02');
    nowB = new Date('2026-12-02T07:00:00Z');
    checkIn(a.ctx, shared);
    checkIn(b, shared);

    const bookingA = createBooking(a.ctx, { guestId: guest(a, 'Guest A'), roomId: a.rooms.lkr, channelId: a.channel('walk_in'), checkIn: '2026-12-02', checkOut: '2026-12-03' });
    checkIn(a.ctx, bookingA);
    addExtra(a.ctx, { bookingId: bookingA, extraItemId: a.extra('water'), qty: 3 });
    takePayment(a.ctx, { bookingId: bookingA, rates: { USD: 300_000_000 }, tenders: [{ amountMinor: 2_000, currency: 'USD', method: 'cash' }, { amountMinor: 345_000, currency: 'LKR', method: 'cash' }] });
    checkOut(a.ctx, bookingA);
    const receiptA = issueReceipt(a.ctx, bookingA);

    const guestB = addGuest(b, { name: 'Guest B' });
    const bookingB = createBooking(b, { guestId: guestB, roomId: a.rooms.usd, channelId: a.channel('direct'), checkIn: '2026-12-02', checkOut: '2026-12-04' });
    checkIn(b, bookingB);
    addExtra(b, { bookingId: shared, extraItemId: a.extra('breakfast'), qty: 2 });
    addExtra(b, { bookingId: shared, extraItemId: cola });
    recordExpense(b, { accountId: acct(b, 'exp_gas'), amountMinor: 450_000, paid: 'cash' });
    takePayment(b, { bookingId: bookingB, rates: { USD: 300_000_000 }, tenders: [{ amountMinor: 6_000, currency: 'USD', method: 'cash' }] });
    const receiptB = issueReceipt(b, bookingB);
    expect([receiptA.series, receiptA.number, receiptB.series, receiptB.number]).toEqual(['A', 1, 'B', 1]);
    expect(pendingCount(a.db)).toBeGreaterThan(0);
    expect(pendingCount(dbB)).toBeGreaterThan(0);

    // ---- Back online, over a bad connection.
    ta.loseResponseOnce = true; // server commits A's batch, the answer is lost → A resends everything
    await expect(syncOnce(a.ctx, ta)).rejects.toThrow('connection lost');
    await syncOnce(a.ctx, ta);
    tb.cutAfterRows = 10; // only ten rows of B's batch arrive → B resends the whole batch
    await expect(syncOnce(b, tb)).rejects.toThrow('connection lost');
    await syncOnce(b, tb);
    await syncOnce(a.ctx, ta);

    // Identical data on device A, device B and the server.
    const ca = counts(a.db);
    expect(counts(dbB)).toEqual(ca);
    expect(serverCounts(P)).toEqual(ca);
    expect(fingerprint(b)).toBe(fingerprint(a.ctx));
    expectBalanced(a.ctx);
    expectBalanced(b);
    expect(Number(psql(`select coalesce(sum(base_minor), 0) from public.journal_lines where property_id = ${lit(P)}`))).toBe(0);
    expect(JSON.parse(asUser(owner, `select public.ledger_check(${lit(P)})`))).toEqual({ total: 0, unbalanced_entries: [] });

    // The booking checked in on both devices has each night exactly once, everywhere.
    for (const db of [a.db, dbB]) {
      expect(db.scalar<number>("SELECT COUNT(*) FROM folio_lines WHERE booking_id = ? AND kind = 'night'", [shared], 0)).toBe(3);
    }
    expect(Number(psql(`select count(*) from public.folio_lines where booking_id = ${lit(shared)} and kind = 'night'`))).toBe(3);
    expect(Number(psql(`select count(*) from public.journal_entries e where e.event_type = 'night' and e.source_id in (select id from public.folio_lines where booking_id = ${lit(shared)})`))).toBe(3);
    expect(JSON.stringify(getFolio(b, shared).charges)).toBe(JSON.stringify(getFolio(a.ctx, shared).charges));
    expect(getFolio(a.ctx, shared).charges).toEqual([{ currency: 'LKR', amount: 3 * 1_200_000 + 2 * 150_000 + 30_000 }]);
    // The Cola sold on device B took one from the stock on device A too.
    const colaStock = a.db.scalar<string>('SELECT inventory_item_id FROM extra_items WHERE id = ?', [cola], '');
    expect(stockLevel(a.ctx, colaStock)).toEqual({ qtyMilli: 23_000, valueMinor: 23 * 18_000, avgCostMinor: 18_000 });
    expect(psql(`select coalesce(parent_id, '-') || ' ' || coalesce(is_group, 0) from public.extra_items where id in (${lit(softDrinks)}, ${lit(cola)}) order by is_group desc`)).toBe(`- 1\n${softDrinks} 0`);
    expect(psql(`select series || number from public.receipts where property_id = ${lit(P)} order by series`)).toBe('A1\nB1');

    // Syncing again changes nothing, on the devices or on the server.
    const seq = maxSeq(P);
    const again = [await syncOnce(a.ctx, ta), await syncOnce(b, tb)];
    expect(again.map((r) => r.pushed + r.applied)).toEqual([0, 0]);
    expect(maxSeq(P)).toBe(seq);
    expect(serverCounts(P)).toEqual(ca);

    // Paging: tiny pages return exactly the same rows, in the same order, as one big page.
    const paged: number[] = [];
    for (let since = 0; ; ) {
      const page = await ta.pull(P, a.ctx.deviceId, since, 7);
      expect(page.rows.length).toBeLessThanOrEqual(7);
      paged.push(...page.rows.map((r) => r.seq));
      since = page.cursor;
      if (!page.more) break;
    }
    const everything = (await pullAll(ta, P)).map((r) => r.seq);
    expect(paged).toEqual(everything);
    expect(everything).toEqual([...everything].sort((x, y) => x - y));
    expect(everything).toHaveLength(Object.values(ca).reduce((s, n) => s + n, 0));

    // ---- Roles: a staff login never receives ledger rows, and passport data is masked for it.
    const ts = new PgTransport(staff);
    const staffRows = await pullAll(ts, P);
    const staffTables = new Set(staffRows.map((r) => r.table));
    for (const hidden of ['journal_entries', 'journal_lines', 'payments', 'receipts', 'expenses', 'recurring_expenses', 'suppliers', 'cash_counts', 'audit_log']) {
      expect(staffTables.has(hidden), hidden).toBe(false);
    }
    for (const visible of ['bookings', 'guests', 'rooms', 'folio_lines', 'extra_items', 'stock_movements']) expect(staffTables.has(visible), visible).toBe(true);
    const staffGuest = staffRows.find((r) => r.table === 'guests' && r.row.id === sharedGuest)!;
    expect(staffGuest.row.name).toBe('Shared Guest');
    expect(staffGuest.row.passport_enc).toBeNull();
    const ownerGuest = (await pullAll(ta, P)).find((r) => r.table === 'guests' && r.row.id === sharedGuest)!;
    expect(ownerGuest.row.passport_enc).toBe('ciphertext-of-passport');
    expect((await pullAll(tb, P)).some((r) => r.table === 'journal_lines')).toBe(true);
    // Same rules for direct table access through RLS.
    expect(asUser(staff, 'select count(*) from public.journal_lines')).toBe('0');
    expect(asUser(staff, 'select count(*) from public.guests')).toBe('0');
    expect(Number(asUser(staff, 'select count(*) from public.bookings'))).toBe(ca.bookings);
    expect(Number(asUser(manager, 'select count(*) from public.journal_lines'))).toBe(ca.journal_lines);
    expect(asUser(stranger, 'select count(*) from public.bookings')).toBe('0');
    // Staff may add facts (an extra and its journal entry) but cannot overwrite master data.
    const staffPush = await ts.push(P, 'staff-device', [
      { table: 'guests', row: { ...staffGuest.row, name: 'Hacked', updated_at: '2099-01-01T00:00:00.000Z' } },
      { table: 'property', row: { id: P, property_id: P, name: 'Hacked' } },
    ]);
    expect(staffPush).toEqual({ accepted: 0, skipped: 2 });

    // ---- Calendar links (iCal export): one secret token per room, the same on every call.
    const link = asUser(owner, `select public.ensure_calendar_link(${lit(P)}, ${lit(a.rooms.lkr)})`);
    expect(link).toMatch(/^[0-9a-f]{64}$/);
    expect(asUser(manager, `select public.ensure_calendar_link(${lit(P)}, ${lit(a.rooms.lkr)})`)).toBe(link);
    expect(asUser(owner, `select public.ensure_calendar_link(${lit(P)}, ${lit(a.rooms.usd)})`)).not.toBe(link);
    expect(() => asUser(stranger, `select public.ensure_calendar_link(${lit(P)}, ${lit(a.rooms.lkr)})`)).toThrow(/not_a_member/);
    expect(() => asUser(staff, `select public.ensure_calendar_link(${lit(P)}, ${lit(a.rooms.lkr)})`)).toThrow(/not_allowed/);
    expect(() => asUser(owner, `select public.ensure_calendar_link(${lit(P)}, 'room-of-nobody')`)).toThrow(/room_not_found/);
    expect(() => psql(`set role anon;\nselect public.ensure_calendar_link(${lit(P)}, ${lit(a.rooms.lkr)})`)).toThrow(/permission denied/);
    expect(() => asUser(owner, 'select token from public.calendar_links')).toThrow(/permission denied/);
    expect(asService(`select room_id from public.calendar_links where token = ${lit(link)}`)).toBe(a.rooms.lkr);

    // ---- My website: owner or manager saves, any member reads, the page reads it with the secret key.
    const other = world('2026-12-01');
    const P2 = other.ctx.propertyId;
    asUser(stranger, `select public.claim_property(${lit(P2)})`);
    asService(`insert into public.subscriptions (property_id, plan, status) values (${lit(P2)}, 'cloud', 'trialing')`);
    const saveSite = (who: string, property: string, content: object, publish: boolean, candidates: string[] = [], design = 'garden') =>
      JSON.parse(asUser(who, `select public.save_my_site(${lit(property)}, ${lit(design)}, ${dollar(JSON.stringify(content))}::jsonb, ${publish}, ${textArray(candidates)})`));
    const photo = (name: string, property = P) => ({ path: `${property}/${name}.jpg`, w: 1600, h: 1200 });
    // The rooms come with the content (0009): the app sends them on every save.
    const rooms = [{ name: 'Garden room', rate_minor: 900_000, currency: 'LKR' }, { name: 'Sea view', rate_minor: 4_500, currency: 'USD' }, { name: 'Dorm bed' }];
    const site = { name: 'Palm Rest', place: 'Ella', tagline: 'Quiet rooms near the station.', about: 'Line one.\nLine two.', whatsapp: '94771234567', phone: '+94 77 123 4567', email: 'stay@example.test', show_prices: true, photos: [photo('aaaaaaaa-0001'), photo('aaaaaaaa-0002')], map: 'https://maps.app.goo.gl/abc123', rooms };
    const { rooms: _sent, ...withoutRooms } = site;
    expect(asUser(owner, `select public.get_my_site(${lit(P)})`)).toBe('');
    expect(() => asUser(stranger, `select public.get_my_site(${lit(P)})`)).toThrow(/not_a_member/);
    expect(() => saveSite(stranger, P, site, true, ['palm-rest-ella'])).toThrow(/not_a_member/);
    expect(() => saveSite(staff, P, site, false)).toThrow(/not_allowed/);
    expect(() => psql(`set role anon;\nselect public.save_my_site(${lit(P)}, 'coast', '{"name":"x"}'::jsonb, false, '{}')`)).toThrow(/permission denied/);
    // Strict content: only known keys and shapes, at most 8 photos, all in the property's own folder.
    for (const [bad, error] of [
      [{ ...site, price_list: 'x' }, /invalid_content/],
      [{ ...site, name: '  ' }, /invalid_name/],
      [{ ...site, tagline: 'x'.repeat(141) }, /invalid_tagline/],
      [{ ...site, whatsapp: '+94 77 123 4567' }, /invalid_whatsapp/],
      [{ ...site, email: 'not an e-mail' }, /invalid_email/],
      [{ ...site, phone: 'call me' }, /invalid_phone/],
      [{ ...site, map: 'https://evil.example/maps' }, /invalid_map/],
      [{ ...site, show_prices: 'yes' }, /invalid_show_prices/],
      [{ ...site, photos: [photo('aaaaaaaa-0001', P2)] }, /invalid_photos/],
      [{ ...site, photos: [{ path: `${P}/../${P2}/aaaaaaaa-0001.jpg`, w: 1, h: 1 }] }, /invalid_photos/],
      [{ ...site, photos: [photo('aaaaaaaa-0001'), photo('aaaaaaaa-0001')] }, /invalid_photos/],
      [{ ...site, photos: Array.from({ length: 9 }, (_, i) => photo(`aaaaaaaa-000${i}`)) }, /invalid_photos/],
      // Rooms: at most 30, each {name} or {name, rate_minor, currency}, prices only while they are shown.
      [{ ...site, rooms: Array.from({ length: 31 }, (_, i) => ({ name: `Room ${i + 1}` })) }, /invalid_rooms/],
      [{ ...site, rooms: { name: 'Garden room' } }, /invalid_rooms/],
      [{ ...site, rooms: ['Garden room'] }, /invalid_rooms/],
      [{ ...site, rooms: [{}] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 7 }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: '  ' }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'x'.repeat(81) }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'Two\nlines' }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'Garden room', note: 'x' }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'Garden room', rate_minor: 900_000 }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'Garden room', rate_minor: '900000', currency: 'LKR' }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'Garden room', rate_minor: 9000.5, currency: 'LKR' }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'Garden room', rate_minor: 0, currency: 'LKR' }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'Garden room', rate_minor: -100, currency: 'LKR' }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'Garden room', rate_minor: 1e11, currency: 'LKR' }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'Garden room', rate_minor: 900_000, currency: 'GBP' }] }, /invalid_rooms/],
      [{ ...site, rooms: [{ name: 'Garden room', rate_minor: 900_000, currency: 'LKR', capacity: 2 }] }, /invalid_rooms/],
      [{ ...site, show_prices: false }, /invalid_rooms/],
      [{ ...site, show_prices: undefined }, /invalid_rooms/], // no show_prices key at all: prices are off
    ] as const) {
      expect(() => saveSite(owner, P, bad, false), String(error)).toThrow(error);
    }
    expect(() => saveSite(owner, P, { ...site, whatsapp: '', phone: '', email: '' }, true, ['palm-rest-ella'])).toThrow(/needs_contact/);
    expect(() => saveSite(owner, P, site, true, ['palm-rest-ella'], 'disco')).toThrow(/invalid_design/);
    // A reserved or taken address is never given: another guesthouse already has palm-rest-ella.
    expect(saveSite(stranger, P2, { name: 'Palm Rest', place: 'Ella', whatsapp: '94770000000' }, true, ['palm-rest-ella'])).toMatchObject({ slug: 'palm-rest-ella', published: true });
    expect(() => saveSite(stranger, P2, { name: 'Other' }, true, ['x'])).toThrow(/needs_contact/);
    const first = saveSite(owner, P, site, true, ['app', 'palm-rest', 'palm-rest-ella', 'palm-rest-ella-2', 'palm-rest-ella-3']);
    expect(first).toMatchObject({ slug: 'palm-rest-ella-2', design: 'garden', published: true, plan_active: true, content: site });
    // Saving again keeps the address, also for the manager and also after taking the page offline.
    expect(saveSite(manager, P, { ...site, tagline: 'New line.' }, true, ['something-else'], 'evening')).toMatchObject({ slug: 'palm-rest-ella-2', design: 'evening' });
    expect(saveSite(owner, P, site, false, ['something-else'])).toMatchObject({ slug: 'palm-rest-ella-2', published: false });
    expect(asService(`select public.site_page('palm-rest-ella-2')`)).toBe('');
    expect(saveSite(owner, P, site, true, [])).toMatchObject({ slug: 'palm-rest-ella-2', published: true });
    expect(JSON.parse(asUser(staff, `select public.get_my_site(${lit(P)})`))).toMatchObject({ slug: 'palm-rest-ella-2' });
    // The page: what the owner typed and exactly the rooms the app sent, in that order; prices only when switched on.
    const page = JSON.parse(asService(`select public.site_page('Palm-Rest-Ella-2')`));
    expect(page).toMatchObject({ slug: 'palm-rest-ella-2', design: 'garden' });
    expect(page.content).toEqual(withoutRooms);
    expect(Object.keys(page).sort()).toEqual(['content', 'design', 'rooms', 'slug', 'updated_at']);
    expect(page.rooms).toEqual(rooms);
    // Not the synced rooms table any more: its rooms are not on the page unless the app sends them.
    expect(Number(psql(`select count(*) from public.rooms where property_id = ${lit(P)}`))).toBeGreaterThan(0);
    expect(page.rooms.map((r: { name: string }) => r.name)).not.toContain('Room 1');
    const unpriced = rooms.map((r) => ({ name: r.name }));
    saveSite(owner, P, { ...site, show_prices: false, rooms: unpriced }, true);
    expect(JSON.parse(asService(`select public.site_page('palm-rest-ella-2')`)).rooms).toEqual(unpriced);
    // A price that slipped into the stored content (rows from before 0009, a hand edit) is still never shown while prices are off.
    psql(`update public.sites set content = jsonb_set(content, '{rooms}', ${dollar(JSON.stringify(rooms))}::jsonb) where property_id = ${lit(P)}`);
    expect(JSON.parse(asService(`select public.site_page('palm-rest-ella-2')`)).rooms).toEqual(unpriced);
    saveSite(owner, P, { ...site, rooms: [] }, true);
    expect(JSON.parse(asService(`select public.site_page('palm-rest-ella-2')`)).rooms).toEqual([]);
    saveSite(owner, P, withoutRooms, true);
    expect(JSON.parse(asService(`select public.site_page('palm-rest-ella-2')`)).rooms).toEqual([]);
    saveSite(owner, P, { ...site, show_prices: false, rooms: unpriced }, true);
    // A plan is needed to publish (0014): a guesthouse that never had a subscription saves a draft only.
    const free = world('2026-12-01');
    const P3 = free.ctx.propertyId;
    asUser(manager, `select public.claim_property(${lit(P3)})`);
    expect(psql(`select count(*) from public.subscriptions where property_id = ${lit(P3)}`)).toBe('0');
    const lake = { name: 'Lake View', place: 'Kandy', whatsapp: '94771112222', show_prices: true, rooms: [{ name: 'Double', rate_minor: 1_200_000, currency: 'LKR' }] };
    expect(() => saveSite(manager, P3, lake, true, ['lake-view'])).toThrow(/part of the Cloud plan/);
    expect(saveSite(manager, P3, lake, false, ['lake-view'])).toMatchObject({ slug: null, published: false, plan_active: false, content: lake });
    expect(asService(`select public.site_page('lake-view')`)).toBe('');
    expect(asService('select string_agg(slug, \',\') from public.published_sites()')).toBe('palm-rest-ella,palm-rest-ella-2');
    expect(asService(`select public.site_page('palm-rest')`)).toBe('');
    expect(() => asUser(owner, `select public.site_page('palm-rest-ella-2')`)).toThrow(/permission denied/);
    expect(() => psql(`set role anon;\nselect public.site_page('palm-rest-ella-2')`)).toThrow(/permission denied/);
    expect(() => psql(`set role anon;\nselect * from public.published_sites()`)).toThrow(/permission denied/);
    expect(() => asUser(owner, 'select * from public.sites')).toThrow(/permission denied/);

    // ---- Tenant isolation.
    await expect(new PgTransport(stranger).pull(P, 'x', 0, 10)).rejects.toThrow(/not_a_member/);
    await expect(new PgTransport(stranger).push(P, 'x', [])).rejects.toThrow(/not_a_member/);
    const tx = new PgTransport(stranger);
    const roomOfP1 = a.db.get<Record<string, string | number | null>>('SELECT * FROM rooms WHERE id = ?', [a.rooms.lkr])!;
    const hijack = await tx.push(P2, 'x', [
      { table: 'rooms', row: roomOfP1 }, // row of another property
      { table: 'rooms', row: { ...roomOfP1, property_id: P2, name: 'Stolen', updated_at: '2099-01-01T00:00:00.000Z' } }, // same id, relabelled
      { table: 'pg_authid', row: { id: 'x', property_id: P2 } }, // not a synced table
      { table: 'journal_lines; drop table public.rooms', row: { id: 'x', property_id: P2 } },
    ]);
    expect(hijack).toEqual({ accepted: 0, skipped: 4 });
    expect(psql(`select name || '|' || property_id from public.rooms where id = ${lit(a.rooms.lkr)}`)).toBe(`Room 1|${P}`);
    enableSync(other.db);
    asUser(stranger, `select public.register_device(${lit(P2)}, ${lit(other.ctx.deviceId)}, 'Phone', 'A')`);
    await syncOnce(other.ctx, tx);
    expect(serverCounts(P)).toEqual(ca);
    expect(serverCounts(P2)).toEqual(counts(other.db));
    expect((await pullAll(tx, P2)).every((r) => r.row.property_id === P2)).toBe(true);

    // ---- The ledger is append-only on the server too, even for the database owner.
    const line = a.db.get<{ id: string }>('SELECT id FROM journal_lines LIMIT 1')!.id;
    expect(() => psql(`update public.journal_lines set base_minor = 0 where id = ${lit(line)}`)).toThrow(/append-only/);
    expect(() => psql(`delete from public.journal_lines where id = ${lit(line)}`)).toThrow(/append-only/);
    expect(() => psql(`delete from public.receipts where property_id = ${lit(P)}`)).toThrow(/append-only/);
    expect(() => asUser(owner, `delete from public.journal_lines where id = ${lit(line)}`)).toThrow(/permission denied/);
    expect(() => asUser(owner, `insert into public.rooms (id, property_id) values ('x', ${lit(P)})`)).toThrow(/permission denied/);
    // A resent journal line with different content never replaces the stored one.
    const original = a.db.get<Record<string, string | number | null>>('SELECT * FROM journal_lines WHERE id = ?', [line])!;
    expect(await ta.push(P, a.ctx.deviceId, [{ table: 'journal_lines', row: { ...original, base_minor: 1, txn_minor: 1 } }])).toEqual({ accepted: 0, skipped: 1 });
    expect(Number(psql(`select base_minor from public.journal_lines where id = ${lit(line)}`))).toBe(original.base_minor);

    // ---- Lapsed subscription: still readable and exportable, but no new data is accepted.
    asService(`update public.subscriptions set status = 'canceled' where property_id = ${lit(P)}`);
    addExtra(a.ctx, { bookingId: shared, extraItemId: a.extra('beer') });
    await expect(syncOnce(a.ctx, ta)).rejects.toThrow(/subscription_lapsed/);
    expect(pendingCount(a.db)).toBeGreaterThan(0); // nothing is dropped; it waits for the renewal
    expect((await ta.pull(P, a.ctx.deviceId, 0, 5)).rows).toHaveLength(5);
    const exported = JSON.parse(asUser(owner, `select public.export_my_data(${lit(P)})`));
    expect(exported.tables.journal_lines).toHaveLength(ca.journal_lines);
    expect(exported.tables.journal_lines[0].server_seq).toBeUndefined();
    expect(() => asUser(manager, `select public.export_my_data(${lit(P)})`)).toThrow(/owner_only/);
    // A lapsed plan hides the website (0014) without deleting it: not shown, not in the sitemap, not
    // published again, still published and readable in the app, and it can still be taken offline.
    expect(asService(`select public.site_page('palm-rest-ella-2')`)).toBe('');
    expect(asService('select string_agg(slug, \',\') from public.published_sites()')).toBe('palm-rest-ella');
    expect(() => saveSite(owner, P, { ...site, tagline: 'Still here.' }, true)).toThrow(/part of the Cloud plan/);
    expect(JSON.parse(asUser(owner, `select public.get_my_site(${lit(P)})`))).toMatchObject({ slug: 'palm-rest-ella-2', published: true, plan_active: false });
    expect(saveSite(owner, P, site, false)).toMatchObject({ slug: 'palm-rest-ella-2', published: false, plan_active: false });
    expect(asService(`select public.site_page('palm-rest-ella-2')`)).toBe('');
    asService(`update public.subscriptions set status = 'active' where property_id = ${lit(P)}`);
    await syncOnce(a.ctx, ta);
    await syncOnce(b, tb);
    expect(pendingCount(a.db)).toBe(0);
    expect(counts(dbB)).toEqual(counts(a.db));
    expect(serverCounts(P)).toEqual(counts(a.db));

    // ---- Backups bookkeeping (service key only) and "delete my data" (owner only).
    expect(() => asUser(owner, `select public.take_backup(${lit(P)}, 'x', 1)`)).toThrow(/permission denied|service_only/);
    expect(asService('select * from public.backup_candidates()').split('\n').sort()).toEqual([P, P2].sort());
    asService(`select public.take_backup(${lit(P)}, ${lit(`backups/${P}/2026-12-02.json.gz`)}, 12345)`);
    expect(asService('select * from public.backup_candidates()')).toBe(P2);
    expect(() => asUser(manager, `select public.delete_my_data(${lit(P)})`)).toThrow(/owner_only/);
    // Not while the payment runs (0016): the owner would lose sight of it and keep paying.
    expect(() => asUser(owner, `select public.delete_my_data(${lit(P)})`)).toThrow(/subscription_active/);
    expect(psql(`select count(*) from public.property_members where property_id = ${lit(P)}`)).not.toBe('0');
    asService(`update public.subscriptions set status = 'canceled' where property_id = ${lit(P)}`);
    const deleted = JSON.parse(asUser(owner, `select public.delete_my_data(${lit(P)})`));
    expect(deleted.rows_deleted).toBe(Object.values(counts(a.db)).reduce((s, n) => s + n, 0));
    expect(deleted.storage_paths).toEqual([`backups/${P}/2026-12-02.json.gz`]);
    expect(Object.values(serverCounts(P)).every((n) => n === 0)).toBe(true);
    expect(psql(`select count(*) from public.property_members where property_id = ${lit(P)}`)).toBe('0');
    expect(psql(`select count(*) from public.calendar_links where property_id = ${lit(P)}`)).toBe('0');
    expect(psql(`select count(*) from public.sites where property_id = ${lit(P)}`)).toBe('0');
    expect(psql(`select count(*) from public.sites where property_id = ${lit(P2)}`)).toBe('1');
    expect(asUser(owner, 'select count(*) from public.deletion_requests where completed_at is not null')).toBe('1');
    // The other property is untouched, and append-only is back in force after the purge.
    expect(serverCounts(P2)).toEqual(counts(other.db));
    expect(() => psql(`delete from public.audit_log where property_id = ${lit(P2)}`)).toThrow(/append-only/);
    // The devices keep their local data.
    expectBalanced(a.ctx);
  }, 120_000);

  /**
   * "My website" is part of the Cloud plan (0014): without a plan an owner saves a draft but cannot
   * publish, and a published page is shown only while the plan is active. Nothing is deleted when
   * the plan ends, and the page comes back by itself with the plan.
   */
  it('my website needs the Cloud plan: draft without it, shown only while the plan is active', () => {
    const host = randomUUID();
    const G = randomUUID();
    psql(`insert into auth.users (id, email) values (${lit(host)}, 'sea-breeze@example.test')`);
    asUser(host, `select public.claim_property(${lit(G)})`);
    const save = (content: object, publish: boolean) =>
      JSON.parse(asUser(host, `select public.save_my_site(${lit(G)}, 'coast', ${dollar(JSON.stringify(content))}::jsonb, ${publish}, array['sea-breeze'])`));
    const mine = () => JSON.parse(asUser(host, `select public.get_my_site(${lit(G)})`));
    const page = () => asService(`select public.site_page('sea-breeze')`);
    const listed = () => asService(`select coalesce(string_agg(slug, ','), '') from public.published_sites()`).split(',').includes('sea-breeze');
    const plan = (status: string) => asService(`insert into public.subscriptions (property_id, plan, status) values (${lit(G)}, 'cloud', ${lit(status)}) on conflict (property_id) do update set status = excluded.status`);
    const needsCloud = /Your own website is now part of the Cloud plan/;
    const draft = { name: 'Sea Breeze', place: 'Mirissa', tagline: 'Rooms by the beach.', whatsapp: '94771230000', show_prices: false, photos: [], rooms: [{ name: 'Double' }] };

    // No plan: the draft is saved, publishing is refused (before any field check), nothing is shown.
    expect(save(draft, false)).toMatchObject({ slug: null, published: false, plan_active: false, content: draft });
    expect(() => save(draft, true)).toThrow(needsCloud);
    expect(() => save({ ...draft, whatsapp: 'not a number' }, true)).toThrow(needsCloud);
    expect(mine()).toMatchObject({ slug: null, published: false, plan_active: false, content: draft });
    expect(page()).toBe('');
    expect(listed()).toBe(false);

    // With the plan: published and shown, and in the sitemap.
    plan('active');
    expect(save(draft, true)).toMatchObject({ slug: 'sea-breeze', published: true, plan_active: true });
    expect(JSON.parse(page())).toMatchObject({ slug: 'sea-breeze', design: 'coast', rooms: [{ name: 'Double' }] });
    expect(listed()).toBe(true);

    // The plan ends: not shown and not in the sitemap, but nothing is deleted; publishing is refused, a draft still saves.
    plan('canceled');
    expect(page()).toBe('');
    expect(listed()).toBe(false);
    expect(mine()).toMatchObject({ slug: 'sea-breeze', published: true, plan_active: false, content: draft });
    expect(() => save({ ...draft, tagline: 'New line.' }, true)).toThrow(needsCloud);
    expect(mine()).toMatchObject({ published: true, content: draft });

    // The plan is back: the page shows again by itself, as it was.
    plan('past_due');
    expect(JSON.parse(page())).toMatchObject({ slug: 'sea-breeze', content: { name: 'Sea Breeze', tagline: 'Rooms by the beach.' } });
    expect(listed()).toBe(true);
    expect(mine()).toMatchObject({ published: true, plan_active: true });
  });

  /**
   * Accounts (0016): a guesthouse id is linked only to the account it belongs to. After "Delete my
   * Cloud data" nothing re-links it by itself, nobody else can take it over (with its paid
   * subscription), and the data cannot be deleted while the payment still runs. Staff can be added
   * before they have an account and are let in at their first sign-in.
   */
  it('accounts: deletion waits for the payment, a deleted guesthouse stays the owner\'s, staff are let in later', () => {
    const own = randomUUID();
    const kamal = randomUUID();
    const other = randomUUID();
    const H = randomUUID();
    psql(`insert into auth.users (id, email) values (${lit(own)}, 'nimal@example.test'), (${lit(other)}, 'someone@example.test')`);
    const claim = (who: string, again?: boolean) => JSON.parse(asUser(who, `select public.claim_property(${lit(H)}${again === undefined ? '' : `, ${again}`})`));
    const members = () => psql(`select coalesce(string_agg(role || ':' || coalesce(app_user_id, '-'), ',' order by role), '') from public.property_members where property_id = ${lit(H)}`);

    expect(claim(own)).toEqual({ property_id: H, role: 'owner' });
    asService(`insert into public.subscriptions (property_id, stripe_customer_id, plan, status) values (${lit(H)}, 'cus_nimal', 'cloud', 'active')`);

    // Staff without an account yet: an invitation, not "user_not_found"; added twice, still one.
    expect(JSON.parse(asUser(own, `select public.add_member(${lit(H)}, ' Kamal@Example.test ', 'staff', 'app-kamal')`))).toEqual({ user_id: null, role: 'staff', invited: true });
    expect(JSON.parse(asUser(own, `select public.add_member(${lit(H)}, 'kamal@example.test', 'staff', 'app-kamal')`))).toMatchObject({ invited: true });
    expect(psql(`select count(*) from public.member_invites where property_id = ${lit(H)}`)).toBe('1');
    expect(() => asUser(own, `select * from public.member_invites`)).toThrow(/permission denied/);
    expect(() => asUser(own, `select public.add_member(${lit(H)}, 'not an e-mail', 'staff', null)`)).toThrow(/invalid_email/);
    expect(() => asUser(other, `select public.add_member(${lit(H)}, 'x@example.test', 'staff', null)`)).toThrow(/not_a_member/);
    // Kamal asks for a sign-in code: Supabase makes the account, and he is let in as the owner said.
    psql(`insert into auth.users (id, email) values (${lit(kamal)}, 'KAMAL@example.test')`);
    expect(members()).toBe('owner:-,staff:app-kamal');
    expect(psql(`select count(*) from public.member_invites where property_id = ${lit(H)}`)).toBe('0');
    expect(JSON.parse(asUser(kamal, 'select coalesce(jsonb_agg(property_id), \'[]\') from public.property_members'))).toEqual([H]);

    // The payment runs: nothing is deleted, everything stays as it was.
    expect(() => asUser(own, `select public.delete_my_data(${lit(H)})`)).toThrow(/subscription_active/);
    for (const status of ['past_due', 'unpaid', 'incomplete', 'paused', 'trialing']) {
      asService(`update public.subscriptions set status = ${lit(status)} where property_id = ${lit(H)}`);
      expect(() => asUser(own, `select public.delete_my_data(${lit(H)})`)).toThrow(/subscription_active/);
    }
    expect(members()).toBe('owner:-,staff:app-kamal');
    expect(psql(`select count(*) from public.deletion_requests where property_id = ${lit(H)}`)).toBe('0');

    // Stopped: deleted. The subscription row stays as the billing record.
    asService(`update public.subscriptions set status = 'canceled' where property_id = ${lit(H)}`);
    asUser(own, `select public.delete_my_data(${lit(H)})`);
    expect(members()).toBe('');
    expect(psql(`select status from public.subscriptions where property_id = ${lit(H)}`)).toBe('canceled');

    // The staff phone that knows the id, or anyone else, cannot become owner of it, also not later.
    expect(() => claim(kamal)).toThrow(/property_unavailable/);
    expect(() => claim(other, true)).toThrow(/property_unavailable/);
    // The owner's own app or browser linking by itself (an older app, the 5-minute timer): refused.
    expect(() => claim(own)).toThrow(/property_deleted/);
    expect(() => claim(own, false)).toThrow(/property_deleted/);
    expect(members()).toBe('');
    // The owner said "upload again": linked again, with its own billing record.
    expect(claim(own, true)).toEqual({ property_id: H, role: 'owner' });
    expect(claim(own)).toEqual({ property_id: H, role: 'owner' });
    expect(asUser(own, `select status from public.subscriptions where property_id = ${lit(H)}`)).toBe('canceled');

    // A subscription row or synced data whose members are gone (their logins were removed) is
    // nobody else's to take either.
    const Q = randomUUID();
    asService(`insert into public.subscriptions (property_id, plan, status) values (${lit(Q)}, 'cloud', 'active')`);
    expect(() => asUser(other, `select public.claim_property(${lit(Q)})`)).toThrow(/property_unavailable/);
    const R = randomUUID();
    const gone = randomUUID();
    psql(`insert into auth.users (id, email) values (${lit(gone)}, 'gone@example.test')`);
    asUser(gone, `select public.claim_property(${lit(R)})`);
    psql(`insert into public.property (id, property_id, name, base_currency, tz_offset_min, default_language, service_charge_bps, passport_retention_days, created_at, updated_at, updated_by_device, server_seq)
          values (${lit(R)}, ${lit(R)}, 'Gone House', 'LKR', 330, 'en', 0, 30, '2026-01-01', '2026-01-01', 'dev', nextval('public.homey_server_seq'))`);
    psql(`delete from auth.users where id = ${lit(gone)}`);
    expect(() => asUser(other, `select public.claim_property(${lit(R)})`)).toThrow(/property_unavailable/);
    // A new guesthouse is claimed as before.
    expect(JSON.parse(asUser(other, `select public.claim_property(${lit(randomUUID())})`))).toMatchObject({ role: 'owner' });
  });

  /**
   * A phone that still runs an older app does not know the columns a newer app added (0009, 0011,
   * 0012) and leaves them out of the rows it pushes. Its edit must not wipe what newer phones stored
   * there (0013); a newer app, which always sends every column, must still be able to clear them.
   */
  it('an older app keeps the columns it does not know; a newer app still clears them', async () => {
    const host = randomUUID();
    psql(`insert into auth.users (id, email) values (${lit(host)}, 'older-app@example.test')`);
    const a = world('2026-12-01');
    const P = a.ctx.propertyId;
    const group = addExtraItem(a.ctx, { name: 'Soft drinks', priceMinor: 0, isGroup: true });
    const cola = addExtraItem(a.ctx, { name: 'Cola', priceMinor: 30_000, parentId: group });
    setUtilityContract(a.ctx, 'electricity', { fixedMinor: 250_000, unitMinor: 6_500 });
    asUser(host, `select public.claim_property(${lit(P)})`);
    asService(`insert into public.subscriptions (property_id, plan, status) values (${lit(P)}, 'cloud', 'active')`);
    asUser(host, `select public.register_device(${lit(P)}, ${lit(a.ctx.deviceId)}, 'New phone', 'A')`);
    const t = new PgTransport(host);
    const pushed: SyncRow[] = [];
    const recording: SyncTransport = { push: (p, d, rows) => (pushed.push(...rows), t.push(p, d, rows)), pull: (p, d, s, l) => t.pull(p, d, s, l) };
    enableSync(a.db);
    await syncOnce(a.ctx, recording);
    // The newer app sends every column, an empty one as null (so the server can tell "clear" from "unknown").
    expect(pushed.find((r) => r.table === 'extra_items' && r.row.id === group)?.row).toHaveProperty('parent_id', null);
    expect(pushed.find((r) => r.table === 'property')?.row).toHaveProperty('water_fixed_minor', null);

    const stored = (table: string, id: string) => JSON.parse(psql(`select to_jsonb(x) - 'server_seq' from public.${table} x where id = ${lit(id)}`));
    expect(stored('extra_items', cola)).toMatchObject({ name: 'Cola', parent_id: group, is_group: 0 });
    expect(stored('property', P)).toMatchObject({ elec_fixed_minor: 250_000, elec_unit_minor: 6_500 });

    // ---- The older phone (app before 0011 / 0012) renames the product and the guesthouse.
    const olderApp = (row: Record<string, unknown>, unknown: string[], change: Record<string, unknown>) => {
      const out: Record<string, unknown> = { ...row, ...change, updated_at: '2026-12-02T06:00:00.000Z', updated_by_device: 'older-phone' };
      for (const c of unknown) delete out[c];
      return out;
    };
    const oldRows = [
      { table: 'property', row: olderApp(stored('property', P), ['elec_fixed_minor', 'elec_unit_minor', 'water_fixed_minor', 'water_unit_minor'], { name: 'Palm Rest Ella' }) },
      { table: 'extra_items', row: olderApp(stored('extra_items', cola), ['parent_id', 'is_group'], { name: 'Cola 330ml' }) },
    ];
    expect(JSON.parse(asUser(host, `select public.sync_push(${lit(P)}, 'older-phone', ${dollar(JSON.stringify(oldRows))}::jsonb)`))).toEqual({ accepted: 2, skipped: 0 });
    expect(stored('extra_items', cola)).toMatchObject({ name: 'Cola 330ml', parent_id: group, is_group: 0 });
    expect(stored('property', P)).toMatchObject({ name: 'Palm Rest Ella', elec_fixed_minor: 250_000, elec_unit_minor: 6_500, water_fixed_minor: null });
    // The newer phone receives the rename with its group and contract intact.
    await syncOnce(a.ctx, recording);
    expect(extrasMenu(a.ctx, group).map((x) => x.name)).toEqual(['Cola 330ml']);

    // ---- The newer phone takes the product out of its group and drops the electricity contract.
    a.setDate('2026-12-03');
    updateExtraItem(a.ctx, cola, { parent_id: null });
    setUtilityContract(a.ctx, 'electricity', { fixedMinor: null, unitMinor: null });
    await syncOnce(a.ctx, recording);
    expect(stored('extra_items', cola)).toMatchObject({ name: 'Cola 330ml', parent_id: null, is_group: 0 });
    expect(stored('property', P)).toMatchObject({ name: 'Palm Rest Ella', elec_fixed_minor: null, elec_unit_minor: null });
  }, 60_000);

  /**
   * Photo uploads, against a stand-in for Supabase Storage: the bucket and object tables and the two
   * path helpers, copied from Supabase's storage schema. With it the migrations' Storage blocks run,
   * so the real policies of 0008, 0010 and 0014 are what is tested: only with an active plan (0014),
   * only into the guesthouse's own folder, within the limits of 0010.
   */
  it('website photos: only with the plan, only into their own folder, within the limits', () => {
    psql(`
      create schema if not exists storage;
      create table if not exists storage.buckets (id text primary key, name text not null, public boolean, file_size_limit bigint, allowed_mime_types text[]);
      create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id), name text not null, owner_id text, unique (bucket_id, name));
      create or replace function storage.foldername(name text) returns text[] language plpgsql as $f$
      declare _parts text[];
      begin
        select string_to_array(name, '/') into _parts;
        return _parts[1:array_length(_parts, 1) - 1];
      end $f$;
      create or replace function storage.extension(name text) returns text language plpgsql as $f$
      declare _parts text[]; _filename text;
      begin
        select string_to_array(name, '/') into _parts;
        select _parts[array_length(_parts, 1)] into _filename;
        return reverse(split_part(reverse(_filename), '.', 1));
      end $f$;
      alter table storage.objects enable row level security;
      grant usage on schema storage to authenticated, service_role;
      grant select, insert, delete on storage.objects to authenticated;
      grant all on storage.objects, storage.buckets to service_role;
      grant execute on all functions in schema storage to authenticated, service_role;`);
    for (const f of ['migrations/0005_storage.sql', 'migrations/0008_sites.sql', 'migrations/0010_sites_free.sql', 'migrations/0014_sites_premium.sql']) psql('', { file: resolve(SUPABASE, f) });
    expect(psql(`select public || ',' || file_size_limit || ',' || array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'site-photos'`)).toBe('true,1572864,image/jpeg');

    // A new account with guesthouses of its own and no subscription at all.
    const host = randomUUID();
    const other = randomUUID();
    psql(`insert into auth.users (id, email) values (${lit(host)}, 'host@example.test'), (${lit(other)}, 'other@example.test')`);
    const [F1, F2, F3, F4] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const f of [F1, F2, F3, F4]) asUser(host, `select public.claim_property(${lit(f)})`);
    expect(psql(`select count(*) from public.subscriptions where property_id in (${[F1, F2, F3, F4].map(lit).join(', ')})`)).toBe('0');
    const upload = (who: string, name: string) => asUser(who, `insert into storage.objects (bucket_id, name, owner_id) values ('site-photos', ${lit(name)}, ${lit(who)})`);
    const file = (folder: string, n: number) => `${folder}/photo-${String(n).padStart(4, '0')}.jpg`;
    const refused = /row-level security/;
    const plan = (f: string, status: string) => asService(`insert into public.subscriptions (property_id, plan, status) values (${lit(f)}, 'cloud', ${lit(status)}) on conflict (property_id) do update set status = excluded.status`);

    // No plan, no photos (0014). With the plan, the owner adds them.
    expect(() => upload(host, file(F1, 1)), 'no plan').toThrow(refused);
    for (const f of [F1, F2, F3, F4]) plan(f, 'active');
    upload(host, file(F1, 1));
    expect(() => upload(other, file(F1, 2)), 'not a member').toThrow(refused);
    expect(() => upload(host, file(randomUUID(), 1)), 'a folder nobody claimed').toThrow(refused);
    expect(() => upload(host, `${F1}/deeper/photo-0002.jpg`), 'a sub-folder').toThrow(refused);
    expect(() => upload(host, `${F1}/photo-0002.png`), 'not a .jpg').toThrow(refused);
    expect(() => upload(host, 'photo-0002.jpg'), 'no folder').toThrow(refused);
    expect(() => asUser(host, `insert into storage.objects (bucket_id, name) values ('backups', ${lit(`${F1}/x.jpg`)})`), 'another bucket').toThrow(refused);
    expect(() => psql(`set role anon;\ninsert into storage.objects (bucket_id, name) values ('site-photos', ${lit(file(F1, 3))})`)).toThrow(/permission denied/);
    // Staff of a guesthouse may not add photos; a manager may.
    asUser(host, `select public.add_member(${lit(F1)}, 'other@example.test', 'staff', null)`);
    expect(() => upload(other, file(F1, 2)), 'staff').toThrow(refused);
    psql(`update public.property_members set role = 'manager' where property_id = ${lit(F1)} and user_id = ${lit(other)}`);
    upload(other, file(F1, 2));

    // At most 20 files in one guesthouse's folder, also when they come in one statement.
    for (let n = 3; n <= 20; n++) upload(host, file(F1, n));
    expect(() => upload(host, file(F1, 21)), '21st file in one folder').toThrow(refused);
    expect(() => asUser(host, `insert into storage.objects (bucket_id, name) select 'site-photos', ${lit(F2)} || '/bulk-' || lpad(n::text, 4, '0') || '.jpg' from generate_series(1, 21) n`), 'bulk insert').toThrow(refused);
    expect(psql(`select count(*) from storage.objects where name like ${lit(`${F2}/%`)}`)).toBe('0');
    // Deleting makes room again.
    asUser(host, `delete from storage.objects where bucket_id = 'site-photos' and name = ${lit(file(F1, 20))}`);
    upload(host, file(F1, 21));

    // At most 60 for one account over all its guesthouses: claiming more guesthouses gives no more room.
    for (const f of [F2, F3]) for (let n = 1; n <= 20; n++) upload(host, file(f, n));
    expect(Number(psql(`select count(*) from storage.objects where bucket_id = 'site-photos'`))).toBe(60);
    expect(() => upload(host, file(F4, 1)), '61st file of the account').toThrow(refused);

    // The page check sees Storage now: a photo must have been uploaded before the page may show it.
    const content = (photos: string[]) => ({ name: 'Hill Top', whatsapp: '94770001111', photos: photos.map((path) => ({ path, w: 800, h: 600 })) });
    const save = (photos: string[]) => asUser(host, `select public.save_my_site(${lit(F1)}, 'coast', ${dollar(JSON.stringify(content(photos)))}::jsonb, true, array['hill-top'])`);
    expect(JSON.parse(save([file(F1, 1), file(F1, 2)]))).toMatchObject({ slug: 'hill-top', published: true });
    expect(() => save([file(F1, 1), file(F1, 22)])).toThrow(/invalid_photos/);
    expect(() => save([file(F2, 1)])).toThrow(/invalid_photos/);

    // Listing and deleting: only the owner and manager of that guesthouse.
    expect(asUser(other, `select count(*) from storage.objects where name like ${lit(`${F2}/%`)}`)).toBe('0');
    expect(asUser(host, `select count(*) from storage.objects where name like ${lit(`${F2}/%`)}`)).toBe('20');
    asUser(other, `delete from storage.objects where name like ${lit(`${F2}/%`)}`);
    expect(psql(`select count(*) from storage.objects where name like ${lit(`${F2}/%`)}`)).toBe('20');

    // The plan ends: no new photos, but the owner can still remove them; nothing is removed by itself.
    plan(F2, 'canceled');
    asUser(host, `delete from storage.objects where bucket_id = 'site-photos' and name = ${lit(file(F2, 20))}`);
    expect(psql(`select count(*) from storage.objects where name like ${lit(`${F2}/%`)}`)).toBe('19');
    expect(() => upload(host, file(F2, 20)), 'plan ended').toThrow(refused);
    plan(F2, 'active');
    upload(host, file(F2, 20));
  }, 60_000);

  /**
   * The daily backup (0015). The cron secret is made inside the database, once, and handed to no one:
   * the daily-backup function can only ask whether the header it got is that secret. Where pg_cron is
   * installed the job is scheduled and its command is run here against a stand-in for pg_net's
   * net.http_post. Restore points older than 30 days expire; the oldest backup is due first.
   */
  it('daily backup: the secret stays in the database, the job sends it, restore points expire after 30 days', () => {
    const migration = resolve(SUPABASE, 'migrations/0015_daily_backup.sql');
    const secret = () => psql(`select coalesce((select value from private.config where key = 'cron_secret'), '')`);
    const ok = (guess: string | null) => asService(`select public.cron_secret_ok(${guess === null ? 'null' : lit(guess)})`);

    // Made once, at least 32 random bytes, and a second run keeps it.
    const first = secret();
    expect(first).toMatch(/^[0-9a-f]{96}$/);
    psql('', { file: migration });
    expect(secret()).toBe(first);

    // Only the stored value passes; only the service key may ask; nobody can read it.
    expect(ok(first)).toBe('t');
    for (const wrong of [`${first.slice(0, -1)}${first.endsWith('0') ? '1' : '0'}`, first.toUpperCase(), `${first} `, first.slice(0, 64), '', null]) {
      expect(ok(wrong), String(wrong)).toBe('f');
    }
    expect(() => asUser(owner, `select public.cron_secret_ok(${lit(first)})`)).toThrow(/permission denied/);
    expect(() => psql(`set role anon;\nselect public.cron_secret_ok(${lit(first)})`)).toThrow(/permission denied/);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      expect(() => psql(`set role ${role};\nselect value from private.config where key = 'cron_secret'`), role).toThrow(/permission denied/);
    }
    // A placeholder is no secret: refused, and replaced by the next run.
    psql(`update private.config set value = 'unset' where key = 'cron_secret'`);
    expect(ok('unset')).toBe('f');
    psql('', { file: migration });
    const current = secret();
    expect(current).toMatch(/^[0-9a-f]{96}$/);
    expect(current).not.toBe(first);
    expect(ok(current)).toBe('t');

    // The schedule, where this Postgres has pg_cron (CI's plain postgres:16 has not: skipped there, as on any server without it).
    const hasCron = psql(`select coalesce(current_setting('cron.database_name', true), '') = current_database()`) === 't';
    if (!hasCron) {
      expect(psql(`select count(*) from pg_extension where extname = 'pg_cron'`)).toBe('0');
    } else {
      // Stand-in for pg_net: records what would be sent (a real pg_net is used as it is when present).
      const stub = psql(`select to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null`) === 't';
      if (stub) {
        psql(`create schema if not exists net;
          create table net.sent (url text, headers jsonb, body jsonb, timeout_milliseconds int);
          create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 2000)
            returns bigint language sql as $f$ insert into net.sent values (url, headers, body, timeout_milliseconds) returning 1::bigint $f$;`);
      }
      psql('', { file: migration });
      psql('', { file: migration }); // rescheduling replaces the job, it does not add one
      expect(psql(`select count(*) || ' ' || min(schedule) from cron.job where jobname = 'homey-daily-backup'`)).toBe('1 30 20 * * *');
      const command = psql(`select command from cron.job where jobname = 'homey-daily-backup'`);
      expect(command).not.toContain(current);
      if (stub) {
        // Without functions_url the job does nothing.
        psql(command);
        expect(psql('select count(*) from net.sent')).toBe('0');
        psql(`insert into private.config values ('functions_url', 'https://project-ref.supabase.co/functions/v1/') on conflict (key) do update set value = excluded.value`);
        psql(command);
        const sent = JSON.parse(psql(`select row_to_json(s) from net.sent s`));
        expect(sent).toMatchObject({ url: 'https://project-ref.supabase.co/functions/v1/daily-backup', body: {}, timeout_milliseconds: 150_000 });
        expect(sent.headers['content-type']).toBe('application/json');
        expect(ok(sent.headers['x-cron-secret'])).toBe('t');
        psql(`delete from private.config where key = 'functions_url'; drop schema net cascade`);
      }
      psql(`select cron.unschedule('homey-daily-backup')`);
    }

    // Restore points: due oldest first, taken, and expired after 30 days.
    const [G, H, K, N] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    for (const id of [G, H, K, N]) {
      psql(`insert into public.property (id, property_id, name, base_currency, tz_offset_min, default_language, service_charge_bps, passport_retention_days, created_at, updated_at, updated_by_device)
            values (${lit(id)}, ${lit(id)}, 'Backup test', 'LKR', 330, 'en', 0, 365, '2026-11-01', '2026-11-01', 'test')`);
      asService(`insert into public.subscriptions (property_id, plan, status) values (${lit(id)}, 'cloud', 'active')`);
    }
    const path = (id: string, daysAgo: number) => `backups/${id}/${daysAgo}-days-ago.json.gz`;
    const old = (id: string, daysAgo: number) =>
      psql(`insert into public.backups (property_id, storage_path, size_bytes, taken_at) values (${lit(id)}, ${lit(path(id, daysAgo))}, 1, now() - interval '${daysAgo} days')`);
    old(H, 5);
    old(K, 2);
    old(G, 31);
    old(G, 29);
    const due = () => asService('select * from public.backup_candidates()').split('\n').filter((p) => ([G, H, K, N] as string[]).includes(p));
    expect(due()).toEqual([N, G, H, K]); // never backed up first, then the oldest last backup: 29, 5, 2 days ago
    const taken = JSON.parse(asService(`select public.take_backup(${lit(G)}, ${lit(`backups/${G}/today.json.gz`)}, 2048)`));
    expect(taken.expired_paths).toEqual([path(G, 31)]);
    expect(psql(`select string_agg(storage_path, ',' order by taken_at) from public.backups where property_id = ${lit(G)}`)).toBe(`${path(G, 29)},backups/${G}/today.json.gz`);
    expect(due()).toEqual([N, H, K]);
    // A guesthouse whose plan ended is no longer backed up, and its old restore points still expire:
    // listed (any property), the files removed by the function, then the rows forgotten.
    asService(`update public.subscriptions set status = 'canceled' where property_id = ${lit(H)}`);
    old(H, 40);
    expect(due()).toEqual([N, K]);
    const expired = () => asService('select * from public.expired_backups()');
    expect(expired()).toBe(path(H, 40));
    expect(asService(`select public.forget_backups(array[${lit(path(H, 40))}, ${lit(path(H, 5))}, ${lit(path(G, 29))}])`)).toBe('1');
    expect(expired()).toBe('');
    expect(psql(`select string_agg(storage_path, ',') from public.backups where property_id = ${lit(H)}`)).toBe(path(H, 5));
    for (const sql of ['select * from public.expired_backups()', `select public.forget_backups(array[${lit(path(H, 5))}])`]) {
      expect(() => asUser(owner, sql)).toThrow(/permission denied/);
    }
    // The owner sees only the restore points of their own guesthouse.
    psql(`insert into public.property_members (property_id, user_id, role) values (${lit(G)}, ${lit(owner)}, 'owner')`);
    expect(asUser(owner, `select count(*) from public.backups where property_id in (${[G, H, K, N].map(lit).join(', ')})`)).toBe('2');
  }, 60_000);

  /**
   * Whether Cloud is on is decided in one place, the row itself (0017, generated column
   * grants_cloud): our price and a live status. The server's gate, the daily backup and the licence
   * the website signs all read it, so a subscription with a price that is not ours grants nothing.
   */
  it('Cloud is on only for our price with a live status, the same for the server and for the licence', () => {
    // Once more, as on a database that already has it (the daily-backup test above re-ran 0015).
    psql('', { file: resolve(SUPABASE, 'migrations/0017_cloud_payments.sql') });
    const host = randomUUID();
    psql(`insert into auth.users (id, email) values (${lit(host)}, 'lake-view@example.test')`);
    const now = new Date().toISOString();
    for (const plan of ['cloud', 'pro', 'free']) {
      for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused', 'incomplete_expired', 'canceled']) {
        const G = randomUUID();
        asUser(host, `select public.claim_property(${lit(G)})`);
        psql(`insert into public.property (id, property_id, name, base_currency, tz_offset_min, default_language, service_charge_bps, passport_retention_days, created_at, updated_at, updated_by_device)
              values (${lit(G)}, ${lit(G)}, 'Lake View', 'LKR', 330, 'en', 0, 365, '2026-11-01', '2026-11-01', 'test')`);
        asService(`insert into public.subscriptions (property_id, stripe_subscription_id, plan, status, current_period_end) values (${lit(G)}, 'sub_x', ${lit(plan)}, ${lit(status)}, now() + interval '20 days')`);
        const on = plan !== 'free' && ['active', 'trialing', 'past_due'].includes(status);
        const row = JSON.parse(asService(`select row_to_json(s) from public.subscriptions s where property_id = ${lit(G)}`));
        const what = `${plan}/${status}`;
        expect(row.grants_cloud, what).toBe(on);
        expect(psql(`select private.subscription_allows_push(${lit(G)})`), what).toBe(on ? 't' : 'f');
        expect(asService('select * from public.backup_candidates()').split('\n').includes(G), what).toBe(on);
        const licence = buildLicencePayload({ propertyId: G, plan: row.plan, status: row.status, grantsCloud: row.grants_cloud, currentPeriodEnd: row.current_period_end }, now);
        expect(licence.plan !== 'free', what).toBe(on);
        if (on) expect(JSON.parse(asUser(host, `select public.register_device(${lit(G)}, ${lit(`dev-${G.slice(0, 8)}`)}, 'Phone', null)`)), what).toMatchObject({ created: true });
        else expect(() => asUser(host, `select public.register_device(${lit(G)}, ${lit(`dev-${G.slice(0, 8)}`)}, 'Phone', null)`), what).toThrow(/subscription_lapsed/);
      }
    }
    // Nobody can set it: only plan and status decide.
    expect(() => asService(`update public.subscriptions set grants_cloud = true where stripe_subscription_id = 'sub_x'`)).toThrow(/generated/);
  }, 60_000);

});
