/**
 * Makes the upgrade fixture of one released version: a guesthouse database built by THAT version's
 * own functions, its figures as that version computes them, and a backup file it wrote.
 *
 * For a later release (e.g. v0.1.2), from packages/core:
 *   git worktree add /tmp/homey-v0.1.2 v0.1.2 && ln -s "$PWD/../../node_modules" /tmp/homey-v0.1.2/node_modules
 *   node --experimental-transform-types --no-warnings --import ./test/fixtures/old-code-hooks.mjs test/fixtures/make-fixture.ts /tmp/homey-v0.1.2/packages/core v0.1.2
 * then add the version to RELEASED in test/upgrade.test.ts and remove the worktree (git worktree remove /tmp/homey-v0.1.2).
 * What a release added goes in its own block in buildGuesthouse, behind a `typeof api.<new function>` check, so the older
 * releases still make the same file; its new figures go in facts.ts the same way. v0.1.2 is made with the line above, unchanged.
 * Run it with the code of the release, never with the current code: the point is what the released app wrote.
 *
 * Writes test/fixtures/<version>.sql (the database as SQL text), <version>.facts.json and <version>.hbk.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FIXTURE_NOW, FIXTURE_PASSPHRASE, asStored, computeFacts } from './facts.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Api = any;

/** Repeatable bytes, so the fixture is the same on every run (ids, salts, nonces). */
function seededRandom(seed: number): (n: number) => Uint8Array {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  return (n) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = next() & 0xff;
    return out;
  };
}

const lit = (v: unknown): string => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  return `'${String(v).replace(/'/g, "''").replace(/\n/g, "' || char(10) || '")}'`;
};

/**
 * The whole database as SQL text: tables, one INSERT per row in insertion order (values in the column
 * order of the CREATE TABLE above it), then indexes and triggers.
 */
export function dumpSql(db: Api, header: string): string {
  const objects = db.all("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid") as Array<{ type: string; name: string; sql: string }>;
  const out = [header, 'PRAGMA foreign_keys = OFF;', 'BEGIN;'];
  const tables = objects.filter((o) => o.type === 'table');
  for (const t of tables) out.push(`${t.sql};`);
  for (const t of [...tables.map((x) => x.name), 'sqlite_sequence']) {
    const cols = (db.all(`PRAGMA table_info(${t})`) as Array<{ name: string }>).map((c) => c.name);
    if (cols.length === 0) continue;
    for (const row of db.all(`SELECT ${cols.join(', ')} FROM ${t} ORDER BY rowid`) as Array<Record<string, unknown>>) {
      out.push(`INSERT INTO ${t} VALUES (${cols.map((c) => lit(row[c])).join(', ')});`);
    }
  }
  for (const o of objects.filter((x) => x.type !== 'table')) out.push(`${o.sql};`);
  out.push('COMMIT;', '');
  return out.join('\n');
}

/**
 * A guesthouse as an owner of `api`'s version would have it: the example guesthouse with six weeks
 * of stays, plus what the example lacks. Functions of v0.1.0/v0.1.1 are used throughout; the block "What v0.1.2 added" runs only on code that has `sellBasket`.
 */
export async function buildGuesthouse(api: Api, node: Api): Promise<{ db: Api; ctx: Api; at: { now: Date } }> {
  const random = seededRandom(20261128);
  const at = { now: new Date('2026-11-28T04:00:00Z') };
  const host = { random, clock: () => at.now, tzOffsetMin: 330 };
  const day = (d: string, utc = '05:00') => {
    at.now = new Date(`${d}T${utc}:00Z`);
  };
  const db = node.openNodeDb();
  api.seedDemo(db, host, { language: 'en', days: 40 });
  const ctx = api.openSession(db, host);
  const acct = (key: string) => api.acct(ctx, key);
  const channel = (key: string) => api.stableId(ctx.propertyId, 'channel', key);
  const extra = (key: string) => api.stableId(ctx.propertyId, 'extra', key);
  const owed = (id: string, currency: string) =>
    (api.getFolio(ctx, id).balances as Array<{ currency: string; txn: number }>).find((b) => b.currency === currency)?.txn ?? 0;

  // Staff, a room of the owner's own, a product of their own, an extra cost category.
  day('2026-11-14');
  api.addUser(ctx, { name: 'Kamala', role: 'staff' });
  api.addUser(ctx, { name: 'Ruwan', role: 'manager' });
  const hut = api.addRoom(ctx, { name: 'Garden hut', baseRateMinor: 800_000, currency: 'LKR' });
  api.addSeasonalRate(ctx, { roomId: hut, name: 'Christmas', startDate: '2026-12-20', endDate: '2027-01-05', rateMinor: 1_200_000, currency: 'LKR' });
  const kottu = api.addExtraItem(ctx, { name: 'Kottu', icon: 'meal', priceMinor: 120_000, revenueAccountKey: 'rev_meals', cogsAccountKey: 'exp_cogs_food', estCostMinor: 45_000 });
  const pool = api.addAccount(ctx, { name: 'Pool cleaning', type: 'expense', behavior: 'fixed' });
  api.addRecurringExpense(ctx, { name: 'Pool cleaning', accountId: pool, amountMinor: 1_500_000, dayOfMonth: 15 });

  // Extras with stock: water already sold for weeks before it was linked to stock; beer bought on credit.
  day('2026-11-15');
  const supplier = api.addSupplier(ctx, { name: 'Lanka Wholesale', phone: '+94 77 123 4567' });
  const waterStock = api.addInventoryItem(ctx, { name: 'Water 1L', unit: 'bottle', lowStockMilli: 6_000 });
  api.purchaseStock(ctx, { itemId: waterStock, qtyMilli: 48_000, totalCostMinor: 384_000, paid: 'cash' });
  api.updateExtraItem(ctx, extra('water'), { inventory_item_id: waterStock, stock_qty_milli: 1000 });
  const beerStock = api.addInventoryItem(ctx, { name: 'Lion lager', unit: 'bottle', lowStockMilli: 12_000 });
  api.purchaseStock(ctx, { itemId: beerStock, qtyMilli: 24_000, totalCostMinor: 1_200_000, paid: null, supplierId: supplier, memo: 'Invoice 4471' });
  api.updateExtraItem(ctx, extra('beer'), { inventory_item_id: beerStock, stock_qty_milli: 1000 });

  // Costs: a bill on credit paid in part, a bill in dollars, a bill entered by mistake and voided.
  day('2026-11-16');
  const plumber = api.recordExpense(ctx, { accountId: acct('exp_repairs'), amountMinor: 450_000, supplierId: supplier, memo: 'Plumber', paid: null });
  api.recordExpense(ctx, { accountId: acct('exp_marketing'), amountMinor: 2_500, currency: 'USD', memo: 'Listing photos', paid: 'cash' });
  const wrong = api.recordExpense(ctx, { accountId: acct('exp_other'), amountMinor: 990_000, memo: 'Typed one zero too many', paid: 'cash' });
  api.voidExpense(ctx, wrong, 'Wrong amount');
  api.recordExpense(ctx, { accountId: pool, amountMinor: 1_500_000, memo: 'November', paid: 'bank' });
  day('2026-11-20');
  api.payExpense(ctx, plumber, { method: 'cash', amountMinor: 200_000 });

  // Service charge and a tax switched on: the stays below carry them.
  day('2026-11-17');
  api.updateProperty(ctx, { service_charge_bps: 1000, receipt_footer: 'ස්තූතියි! Thank you!' });
  api.addTax(ctx, { name: 'VAT', rateBps: 1800, appliesTo: 'all', inclusive: false, onServiceCharge: true, enabled: true });

  // Stay A: deposit in dollars, stock extras, a ride, a discount, a void, paid in USD + EUR + LKR card
  // with a tip, checked out, receipt in Sinhala, then a credit note and the credit paid back.
  const maya = api.addGuest(ctx, { name: 'මායා වීරසිංහ', country: 'LK', phone: '+94 71 555 0101', language: 'si' });
  api.setPassport(ctx, maya, { encrypted: 'v1:fixture-ciphertext-not-a-real-passport', consent: true });
  const a = api.createBooking(ctx, { guestId: maya, roomId: hut, channelId: channel('direct'), checkIn: '2026-11-19', checkOut: '2026-11-22', adults: 2 });
  api.receiveDeposit(ctx, { bookingId: a, amountMinor: 5_000, currency: 'USD', method: 'cash' });
  day('2026-11-19');
  api.checkIn(ctx, a);
  api.addExtra(ctx, { bookingId: a, extraItemId: extra('water'), qty: 3 });
  day('2026-11-20');
  api.addExtra(ctx, { bookingId: a, extraItemId: extra('beer'), qty: 2 });
  api.addExtra(ctx, { bookingId: a, extraItemId: extra('breakfast'), qty: 2 });
  api.addExtra(ctx, { bookingId: a, extraItemId: kottu, qty: 1 });
  day('2026-11-21');
  const ride = api.addRide(ctx, { bookingId: a, extraItemId: extra('airport_pickup'), fareMinor: 1_200_000, commissionMinor: 200_000, mode: 'we_collect' });
  api.addDiscount(ctx, { bookingId: a, amountMinor: 100_000, reason: 'Long stay' });
  const twice = api.addExtra(ctx, { bookingId: a, extraItemId: extra('laundry'), qty: 1 });
  api.voidFolioLine(ctx, twice, 'Entered twice');
  day('2026-11-22');
  api.takePayment(ctx, {
    bookingId: a,
    tenders: [
      { amountMinor: 10_000, currency: 'USD', method: 'cash' },
      { amountMinor: 5_000, currency: 'EUR', method: 'cash' },
    ],
    tip: { amountMinor: 50_000, currency: 'LKR', method: 'cash' },
  });
  const rest = owed(a, 'LKR');
  if (rest > 0) api.takePayment(ctx, { bookingId: a, tenders: [{ amountMinor: rest, currency: 'LKR', method: 'card' }] });
  api.checkOut(ctx, a);
  const receipt = api.issueReceipt(ctx, a, { language: 'si' });
  api.addTip(ctx, { bookingId: a, amountMinor: 2_000, currency: 'USD', method: 'cash' });
  day('2026-11-23');
  api.issueCreditNote(ctx, receipt.id, { reason: 'Pickup was late', lineIds: [ride] });
  const credit = -owed(a, 'LKR');
  if (credit > 0) api.refund(ctx, { bookingId: a, from: 'credit', amountMinor: credit, currency: 'LKR', method: 'cash', reason: 'Credit note' });

  // Stay D: Agoda collects the money; the payout arrives.
  const tom = api.addGuest(ctx, { name: 'Tom Okafor', country: 'NG' });
  const d = api.createBooking(ctx, { guestId: tom, roomId: hut, channelId: channel('agoda'), bookingRef: 'AG-5512093', checkIn: '2026-11-23', checkOut: '2026-11-25', adults: 1 });
  api.checkIn(ctx, d);

  // Stay C: booked, deposit taken, cancelled with part of the deposit kept, the rest given back.
  day('2026-11-24');
  const lena = api.addGuest(ctx, { name: 'Lena Fischer', country: 'DE', email: 'lena@example.org' });
  const c = api.createBooking(ctx, { guestId: lena, roomId: hut, channelId: channel('direct'), checkIn: '2026-12-05', checkOut: '2026-12-08', adults: 2 });
  api.receiveDeposit(ctx, { bookingId: c, amountMinor: 300_000, currency: 'LKR', method: 'bank' });

  // Stay B: in the house now, an open bill with part paid, and a checkout half filled in.
  day('2026-11-25');
  api.checkOut(ctx, d);
  const jonas = api.addGuest(ctx, { name: 'Jonas Weber', country: 'DE', language: 'en' });
  const b = api.createBooking(ctx, { guestId: jonas, roomId: hut, channelId: channel('whatsapp'), checkIn: '2026-11-25', checkOut: '2026-11-30', adults: 2, notes: 'Late arrival' });
  api.checkIn(ctx, b);
  api.addExtra(ctx, { bookingId: b, extraItemId: extra('breakfast'), qty: 2 });
  day('2026-11-26');
  api.addExtra(ctx, { bookingId: b, extraItemId: extra('water'), qty: 2 });
  api.addExtra(ctx, { bookingId: b, extraItemId: extra('beer'), qty: 4 });
  api.takePayment(ctx, { bookingId: b, tenders: [{ amountMinor: 500_000, currency: 'LKR', method: 'cash' }] });
  api.saveCheckoutDraft(db, b, {
    tenders: [{ amount: '150', currency: 'USD', method: 'cash' }],
    rates: { USD: '300' },
    tip: '1000',
    tipCurrency: 'LKR',
    discount: '',
    discountReason: '',
    receiptLanguage: 'en',
  });

  // Money: cancellation, the platform's payout, commission, card settlement, bank deposit, exchange, count, drawing.
  day('2026-11-27');
  api.cancelBooking(ctx, c, { reason: 'Flight cancelled', keepDeposit: [{ currency: 'LKR', amountMinor: 100_000 }] });
  api.refund(ctx, { bookingId: c, from: 'deposit', amountMinor: 200_000, currency: 'LKR', method: 'bank', reason: 'Rest of the deposit' });
  const agoda = (api.platformOpenItems(ctx, channel('agoda')) as Array<{ bookingId: string; currency: string; base: number }>).find((i) => i.bookingId === d);
  if (agoda) api.recordPayout(ctx, { channelId: channel('agoda'), receivedMinor: agoda.base - 5_000, feeMinor: 5_000, method: 'bank', items: [{ bookingId: d, currency: agoda.currency }] });
  const commission = (api.commissionOwed(ctx, channel('booking_com')) as Array<{ currency: string; amount: number }>).find((x) => x.currency === 'LKR');
  if (commission && commission.amount > 0) {
    const part = Math.floor(commission.amount / 2);
    api.payCommission(ctx, { channelId: channel('booking_com'), currency: 'LKR', amountMinor: part, paidMinor: part, method: 'bank' });
  }
  api.settleCard(ctx, { grossMinor: 1_000_000, feeMinor: 30_000 });
  api.transferMoney(ctx, { fromAccountId: acct('cash_lkr'), toAccountId: acct('bank'), amountMinor: 5_000_000, memo: 'To the bank' });
  api.transferMoney(ctx, { fromAccountId: acct('cash_usd'), toAccountId: acct('cash_lkr'), amountMinor: 5_000, receivedMinor: 1_490_000, memo: 'Changed dollars' });
  const cashNow = (api.moneyBalances(ctx) as Array<{ accountId: string; amount: number }>).find((m) => m.accountId === acct('cash_lkr'));
  api.countCash(ctx, { accountId: acct('cash_lkr'), countedMinor: (cashNow?.amount ?? 0) - 1_000 });

  // What v0.1.2 added (only when the code has it): product groups, tax on purchases, electricity and
  // water, walk-in basket sales with a tip, a changed and a cancelled sale, "now / at last refill" stock.
  if (typeof api.sellBasket === 'function') {
    // Each action has its own instant, as on a phone (stock "at the last refill" orders its movements by time).
    let minute = 0;
    const tick = (d = '2026-11-27') => day(d, `${d === '2026-11-27' ? '06' : '03'}:${String(++minute).padStart(2, '0')}`);
    tick();
    const drinks = api.addExtraItem(ctx, { name: 'Soft drinks', icon: 'soft_drink', priceMinor: 0, isGroup: true });
    tick();
    const colaStock = api.addInventoryItem(ctx, { name: 'Cola 330ml', unit: 'can', lowStockMilli: 6_000 });
    api.purchaseStock(ctx, { itemId: colaStock, qtyMilli: 12_000, totalCostMinor: 1_200_000, paid: 'cash' });
    tick();
    api.purchaseStock(ctx, { itemId: colaStock, qtyMilli: 12_000, totalCostMinor: 1_320_000, paid: 'cash' });
    tick();
    const cola = api.addExtraItem(ctx, { name: 'Cola', icon: 'soft_drink', priceMinor: 25_000, revenueAccountKey: 'rev_meals', cogsAccountKey: 'exp_cogs_food', estCostMinor: 10_500, parentId: drinks, inventoryItemId: colaStock });
    tick();
    const ginger = api.addExtraItem(ctx, { name: 'Ginger beer', icon: 'soft_drink', priceMinor: 32_000, revenueAccountKey: 'rev_meals', cogsAccountKey: 'exp_cogs_food', estCostMinor: 14_000, parentId: drinks, openingStockMilli: 18_000, stockUnit: 'bottle' });

    // Tax on purchases: switched on; one cost carries the tax inside its amount, the older costs stay as they were.
    tick();
    api.setInputTax(ctx, true);
    tick();
    api.recordExpense(ctx, { accountId: acct('exp_repairs'), amountMinor: 118_000, taxMinor: 18_000, memo: 'Door lock, VAT in the price', paid: 'cash' });

    // Electricity and water: a contract and what three stays used.
    tick();
    api.setUtilityContract(ctx, 'electricity', { fixedMinor: 250_000, unitMinor: 6_500 });
    api.setUtilityContract(ctx, 'water', { fixedMinor: 80_000, unitMinor: 12_000 });
    api.setStayUsage(ctx, a, { electricityMilli: 38_500, waterMilli: 4_200 });
    api.setStayUsage(ctx, d, { electricityMilli: 21_000, waterMilli: 1_500 });
    api.setStayUsage(ctx, b, { electricityMilli: 20_000 });

    // Walk-in sales: one with a tip in rupees, one paid in dollars with a rounding rest, one changed, one cancelled.
    const total = (lines: Array<{ extraItemId: string; qty: number }>) => api.priceBasket(ctx, lines).totalBase as number;
    const basket1 = [{ extraItemId: cola, qty: 3 }, { extraItemId: ginger, qty: 2 }, { extraItemId: extra('water'), qty: 1 }];
    tick();
    const sale1 = api.sellBasket(ctx, { lines: basket1, tenders: [{ amountMinor: total(basket1) + 31_000, currency: 'LKR', method: 'cash' }] });
    tick();
    api.issueSaleReceipt(ctx, sale1.saleId, { language: 'en' });
    const basket2 = [{ extraItemId: cola, qty: 2 }, { extraItemId: extra('beer'), qty: 2 }];
    tick();
    const sale2 = api.sellBasket(ctx, { lines: basket2, tenders: [{ amountMinor: total(basket2), currency: 'LKR', method: 'card' }] });
    tick();
    api.correctSale(ctx, sale2.saleId, { lines: [{ extraItemId: cola, qty: 1 }, { extraItemId: extra('beer'), qty: 2 }], reason: 'One cola less' });
    const basket3 = [{ extraItemId: ginger, qty: 3 }];
    tick();
    const sale3 = api.sellBasket(ctx, { lines: basket3, tenders: [{ amountMinor: total(basket3), currency: 'LKR', method: 'cash' }] });
    tick();
    api.cancelSale(ctx, sale3.saleId, 'The guest left');
    tick('2026-11-28');
    const basket4 = [{ extraItemId: cola, qty: 4 }, { extraItemId: ginger, qty: 3 }, { extraItemId: extra('beer'), qty: 1 }];
    api.sellBasket(ctx, { lines: basket4, tenders: [{ amountMinor: Math.ceil(total(basket4) / 30_000) * 100, currency: 'USD', method: 'cash' }], rates: { USD: 300_000_000 } });
    // The same in dollars to the cent ("rest in USD"): the few rupees above the basket were a tip in v0.1.2.
    tick('2026-11-28');
    const basket5 = [{ extraItemId: cola, qty: 1 }, { extraItemId: ginger, qty: 1 }];
    api.sellBasket(ctx, { lines: basket5, tenders: [{ amountMinor: Math.ceil(total(basket5) / 300), currency: 'USD', method: 'cash' }], rates: { USD: 300_000_000 } });
    // A guest in the house pays more than the bill and the rest is a tip.
    tick();
    const due = owed(b, 'LKR');
    if (due > 0) api.takePayment(ctx, { bookingId: b, tenders: [{ amountMinor: due + 20_000, currency: 'LKR', method: 'cash' }], overpaidAsTip: true });

    // A stock count: two cans fewer than the book says. Cola reads "now / at last refill".
    const book = (api.listInventory(ctx) as Array<{ id: string; qtyMilli: number }>).find((i) => i.id === colaStock);
    tick();
    api.countStock(ctx, { itemId: colaStock, countedMilli: (book?.qtyMilli ?? 0) - 2_000 });
  }

  // Calendar link of a platform, with one night it closed.
  api.setIcalFeed(ctx, { channelId: channel('booking_com'), roomId: hut, url: 'https://ical.booking.com/v1/export?t=fixture-not-real' });
  api.saveIcalBlocks(ctx, channel('booking_com'), hut, [{ uid: 'fixture-1@booking.com', start: '2026-12-12', end: '2026-12-14', summary: 'CLOSED - Not available' }]);

  // Settings of this phone.
  day('2026-11-28', '03:30');
  api.setUiLanguage(db, 'si');
  api.setPreferredCurrency(db, 'USD');
  api.acknowledgeNotice(db, '2026-10-19T05:00:00.000Z');
  db.tx(() => db.setMeta('calendar_offer_seen', '1'));
  api.ownerDrawing(ctx, { amountMinor: 2_000_000, memo: 'School fees' });
  api.ensureRecurringDrafts(ctx);

  // Cloud: switched on, one full round with the server, then a few changes still waiting to be sent.
  api.enableSync(db);
  await api.syncOnce(ctx, new api.MemorySyncServer());
  db.tx(() => db.setMeta('last_sync_at', '2026-11-28T03:31:00.000Z'));
  day('2026-11-28', '04:00');
  api.addExtra(ctx, { bookingId: b, extraItemId: extra('breakfast'), qty: 2 });
  api.markBackupDone(db, '2026-11-27T12:00:00.000Z');
  // October is closed: nothing can be booked into it any more.
  api.updateProperty(ctx, { locked_through: '2026-10-31' });

  at.now = new Date(FIXTURE_NOW);
  return { db, ctx, at };
}

async function main(): Promise<void> {
  const [coreDir, version] = process.argv.slice(2);
  if (!coreDir || !/^v\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('usage: make-fixture.ts <packages/core of the release> <vX.Y.Z>');
  const src = resolve(coreDir, 'src');
  const api = await import(pathToFileURL(join(src, 'index.ts')).href);
  const node = await import(pathToFileURL(join(src, 'drivers/node.ts')).href);
  const { db, ctx } = await buildGuesthouse(api, node);
  const out = dirname(fileURLToPath(import.meta.url));

  const facts = asStored(computeFacts(api, ctx, version));
  const header = `-- Database made by Homesty ${version} (schema ${api.SCHEMA_VERSION}) with its own functions: test/fixtures/make-fixture.ts. Do not edit by hand.`;
  writeFileSync(join(out, `${version}.sql`), dumpSql(db, header));
  writeFileSync(join(out, `${version}.facts.json`), `${JSON.stringify(facts, null, 1)}\n`);
  const backup = api.exportBackup(db, { passphrase: FIXTURE_PASSPHRASE, random: seededRandom(7), now: FIXTURE_NOW });
  writeFileSync(join(out, `${version}.hbk`), backup);
  const rows = Object.values(facts.rowCounts).reduce((s, n) => s + n, 0);
  console.log(`${version}: schema ${api.SCHEMA_VERSION}, ${rows} rows, backup ${backup.length} bytes, trial balance difference ${(facts.trialBalance as { difference: number }).difference}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
