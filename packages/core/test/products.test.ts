import { describe, expect, it } from 'vitest';
import {
  DomainError,
  MIGRATIONS,
  SCHEMA_VERSION,
  addExtra,
  addExtraItem,
  addInventoryItem,
  checkIn,
  createBooking,
  extrasMenu,
  getFolio,
  keepsStockByDefault,
  linkStock,
  listInventory,
  profitBy,
  purchaseStock,
  seedExtras,
  soldAs,
  startStock,
  stockLevel,
  updateExtraItem,
  DICTS,
  createProperty,
} from '../src';
import { nodeRandom, openNodeDb } from '../src/drivers/node';
import { type World, balance, expectBalanced, guest, world } from './helpers';

/** Checked-in guest in Room 1 from 1 to 3 December; the clock stands on 1 December. */
function inHouse(w: World): string {
  const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-01', checkOut: '2026-12-03' });
  checkIn(w.ctx, id);
  return id;
}

/** "Soft drinks" with Cola (LKR 300, costs 180, keep stock: 24) and Fanta (LKR 250, costs 150, no stock). */
function softDrinks(w: World) {
  const group = addExtraItem(w.ctx, { name: 'Soft drinks', icon: 'soft_drink', priceMinor: 0, isGroup: true });
  const cola = addExtraItem(w.ctx, { name: 'Cola', icon: 'soft_drink', priceMinor: 30_000, estCostMinor: 18_000, parentId: group, revenueAccountKey: 'rev_drinks', cogsAccountKey: 'exp_cogs_food', openingStockMilli: 24_000 });
  const fanta = addExtraItem(w.ctx, { name: 'Fanta', icon: 'soft_drink', priceMinor: 25_000, estCostMinor: 15_000, parentId: group, revenueAccountKey: 'rev_drinks', cogsAccountKey: 'exp_cogs_food' });
  return { group, cola, fanta };
}

const extraRows = (w: World) => profitBy(w.ctx, '2026-12-01', '2026-12-31', 'extra').rows.map((r) => [r.label, r.count, r.revenue, r.costs, r.profit]);
const stockOf = (w: World, extraId: string): string => w.db.scalar<string | null>('SELECT inventory_item_id FROM extra_items WHERE id = ?', [extraId], null) as string;

describe('product groups', () => {
  it('a group holds two products at different prices; each sells under its own name, the group never', () => {
    const w = world('2026-12-01');
    const { group, cola, fanta } = softDrinks(w);
    const booking = inHouse(w);

    // Bill screen: the group is one tile next to the default products; tapping it shows its two products.
    const top = extrasMenu(w.ctx).map((x) => x.name);
    expect(top).toContain('Soft drinks');
    expect(top).not.toContain('Cola');
    expect(top).toContain('Soft drink'); // the default product is untouched
    expect(extrasMenu(w.ctx, group).map((x) => [x.name, x.price_minor])).toEqual([
      ['Cola', 30_000],
      ['Fanta', 25_000],
    ]);

    addExtra(w.ctx, { bookingId: booking, extraItemId: cola });
    addExtra(w.ctx, { bookingId: booking, extraItemId: fanta });
    const folio = getFolio(w.ctx, booking);
    // Both sales carry the same clock time, so sort by name instead of relying on the order of their ids.
    const extras = folio.lines.filter((l) => l.kind === 'extra').map((l) => [l.item_name, l.gross_minor]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    expect(extras).toEqual([
      ['Cola', 30_000],
      ['Fanta', 25_000],
    ]);
    // Two nights at 9,000 plus 300 + 250.
    expect(folio.charges).toEqual([{ currency: 'LKR', amount: 1_800_000 + 55_000 }]);
    expect(balance(w.ctx, 'rev_drinks')).toBe(-55_000);

    // The group itself is never sold.
    expect(() => addExtra(w.ctx, { bookingId: booking, extraItemId: group })).toThrow(DomainError);
    // Profit per product: Cola cost 180 from stock, Fanta 150 estimated. No row for the group.
    expect(extraRows(w)).toEqual([
      ['Cola', 1, 30_000, 18_000, 12_000],
      ['Fanta', 1, 25_000, 15_000, 10_000],
    ]);
    expectBalanced(w.ctx);
  });

  it('one level only, and a product can only go into a group', () => {
    const w = world('2026-12-01');
    const { group, cola } = softDrinks(w);
    expect(() => addExtraItem(w.ctx, { name: 'Sodas', priceMinor: 0, isGroup: true, parentId: group })).toThrow(DomainError);
    expect(() => updateExtraItem(w.ctx, group, { parent_id: group })).toThrow(DomainError);
    expect(() => updateExtraItem(w.ctx, w.extra('beer'), { parent_id: cola })).toThrow(DomainError);
    // Moving a default product into the group and out again.
    updateExtraItem(w.ctx, w.extra('soft_drink'), { parent_id: group });
    expect(extrasMenu(w.ctx, group).map((x) => x.key ?? x.name)).toEqual(['soft_drink', 'Cola', 'Fanta']);
    updateExtraItem(w.ctx, w.extra('soft_drink'), { parent_id: null });
    expect(extrasMenu(w.ctx).some((x) => x.key === 'soft_drink')).toBe(true);
    // An empty group is not shown on the bill screen.
    const empty = addExtraItem(w.ctx, { name: 'Snacks', priceMinor: 0, isGroup: true });
    expect(extrasMenu(w.ctx).some((x) => x.id === empty)).toBe(false);
    expectBalanced(w.ctx);
  });

  it('hiding a group hides its products from the bill screen and keeps their history', () => {
    const w = world('2026-12-01');
    const { group, cola, fanta } = softDrinks(w);
    const booking = inHouse(w);
    addExtra(w.ctx, { bookingId: booking, extraItemId: fanta });

    updateExtraItem(w.ctx, group, { archived: 1 });
    const top = extrasMenu(w.ctx).map((x) => x.id);
    expect(top).not.toContain(group);
    expect(top).not.toContain(cola);
    expect(top).not.toContain(fanta);
    expect(extrasMenu(w.ctx, group)).toEqual([]);
    // History stays: the bill and the profit figures still show the Fanta that was sold.
    expect(getFolio(w.ctx, booking).lines.filter((l) => l.kind === 'extra').map((l) => [l.item_name, l.gross_minor])).toEqual([['Fanta', 25_000]]);
    expect(extraRows(w)).toEqual([['Fanta', 1, 25_000, 15_000, 10_000]]);

    // Showing the group again brings its products back.
    updateExtraItem(w.ctx, group, { archived: 0 });
    expect(extrasMenu(w.ctx, group).map((x) => x.name)).toEqual(['Cola', 'Fanta']);
    expectBalanced(w.ctx);
  });
});

describe('products that keep stock by themselves', () => {
  it('"Keep stock of this" with 24 pieces: two sales leave 22, booked like any stock-linked extra', () => {
    const w = world('2026-12-01');
    const { cola } = softDrinks(w);
    const item = stockOf(w, cola);
    expect(item).toBeTruthy();
    expect(listInventory(w.ctx).find((i) => i.id === item)).toMatchObject({ name: 'Cola', qtyMilli: 24_000 });
    expect(soldAs(w.ctx, item).map((x) => x.name)).toEqual(['Cola']);
    // Opening stock at the estimated cost: 24 × 180 = 4,320. Dr Inventory / Cr Owner capital.
    expect(stockLevel(w.ctx, item)).toEqual({ qtyMilli: 24_000, valueMinor: 432_000, avgCostMinor: 18_000 });
    expect(balance(w.ctx, 'inventory')).toBe(432_000);
    expect(balance(w.ctx, 'owner_capital')).toBe(-432_000);

    const booking = inHouse(w);
    addExtra(w.ctx, { bookingId: booking, extraItemId: cola });
    addExtra(w.ctx, { bookingId: booking, extraItemId: cola });
    // 2 × 180 = 360 to cost of sales, the same entry as the sale; 4,320 − 360 = 3,960 left on the shelf.
    expect(stockLevel(w.ctx, item)).toEqual({ qtyMilli: 22_000, valueMinor: 396_000, avgCostMinor: 18_000 });
    expect(balance(w.ctx, 'inventory')).toBe(396_000);
    expect(balance(w.ctx, 'exp_cogs_food')).toBe(36_000);
    expect(balance(w.ctx, 'rev_drinks')).toBe(-60_000);
    expect(extraRows(w)).toEqual([['Cola', 2, 60_000, 36_000, 24_000]]);
    expectBalanced(w.ctx);
  });

  it('the same booking as the existing stock link: water linked by hand and Cola made with stock post alike', () => {
    const w = world('2026-12-01');
    const water = addInventoryItem(w.ctx, { name: 'Water 1L', unit: 'bottle' });
    purchaseStock(w.ctx, { itemId: water, qtyMilli: 24_000, totalCostMinor: 24 * 18_000, paid: 'opening' });
    linkStock(w.ctx, w.extra('water'), water);
    const { cola } = softDrinks(w);
    const booking = inHouse(w);
    addExtra(w.ctx, { bookingId: booking, extraItemId: w.extra('water') });
    addExtra(w.ctx, { bookingId: booking, extraItemId: cola });
    const lines = (extraId: string) =>
      w.db.all<{ code: number; base: number }>(
        `SELECT a.code, l.base_minor AS base FROM journal_lines l JOIN accounts a ON a.id = l.account_id
          WHERE l.entry_id = (SELECT entry_id FROM folio_lines WHERE extra_item_id = ?) AND a.key IN ('exp_cogs_food', 'inventory') ORDER BY a.code`,
        [extraId],
      );
    expect(lines(cola)).toEqual([
      { code: 1300, base: -18_000 },
      { code: 5100, base: 18_000 },
    ]);
    expect(lines(w.extra('water'))).toEqual(lines(cola));
    expectBalanced(w.ctx);
  });

  it('unlinking stops the stock movement; the estimate counts only for what was sold without stock', () => {
    const w = world('2026-12-01');
    const { cola } = softDrinks(w);
    const item = stockOf(w, cola);
    const booking = inHouse(w);
    addExtra(w.ctx, { bookingId: booking, extraItemId: cola });
    linkStock(w.ctx, cola, null);
    addExtra(w.ctx, { bookingId: booking, extraItemId: cola });
    expect(stockLevel(w.ctx, item).qtyMilli).toBe(23_000);
    expect(balance(w.ctx, 'exp_cogs_food')).toBe(18_000);
    expect(soldAs(w.ctx, item)).toEqual([]);
    // 180 booked from stock + 180 estimated for the second one; never 3 × 180.
    expect(extraRows(w)).toEqual([['Cola', 2, 60_000, 36_000, 24_000]]);
    // Linking an existing stock item again ("Takes from stock: Cola").
    linkStock(w.ctx, cola, item);
    addExtra(w.ctx, { bookingId: booking, extraItemId: cola });
    expect(stockLevel(w.ctx, item).qtyMilli).toBe(22_000);
    expectBalanced(w.ctx);
  });

  it('a stock item is sold as one product; groups and rides keep no stock', () => {
    const w = world('2026-12-01');
    const { group, cola, fanta } = softDrinks(w);
    const item = stockOf(w, cola);
    linkStock(w.ctx, fanta, item);
    expect(soldAs(w.ctx, item).map((x) => x.name)).toEqual(['Fanta']);
    expect(stockOf(w, cola)).toBeNull(); // unlinked from Cola
    expect(() => startStock(w.ctx, group, 1_000)).toThrow(DomainError);
    expect(() => linkStock(w.ctx, w.extra('tour'), item)).toThrow(DomainError);
    expect(() => startStock(w.ctx, fanta, 1_000)).toThrow(DomainError); // already takes from stock
    // A product made with 0 pieces keeps stock from now on, without an entry.
    const sprite = addExtraItem(w.ctx, { name: 'Sprite', priceMinor: 25_000, estCostMinor: 15_000, parentId: group, openingStockMilli: 0 });
    expect(stockLevel(w.ctx, stockOf(w, sprite))).toMatchObject({ qtyMilli: 0, valueMinor: 0 });
    expectBalanced(w.ctx);
  });

  it('"Keep stock of this" is on for food, drinks and unknown products, off for services', () => {
    expect(['soft_drink', 'breakfast', 'beer', 'water', 'meal', 'star'].map((icon) => keepsStockByDefault({ icon }))).toEqual([true, true, true, true, true, true]);
    expect(['laundry', 'car', 'tuk_tuk', 'tour', 'clock'].map((icon) => keepsStockByDefault({ icon }))).toEqual([false, false, false, false, false]);
    expect(keepsStockByDefault({ kind: 'ride', icon: 'star' })).toBe(false);
    expect(keepsStockByDefault({ icon: 'star', name: 'Laundry' })).toBe(false);
    expect(keepsStockByDefault({ icon: 'star', name: 'Cola' })).toBe(true);
  });

  it('set-up: a ticked default product with "How many now?" keeps stock, empty means no stock', () => {
    const db = openNodeDb();
    const now = new Date('2026-12-01T06:00:00Z');
    const ctx = createProperty(db, { random: nodeRandom, clock: () => now }, { name: 'Palm Rest' });
    seedExtras(
      ctx,
      DICTS.en.extras as Record<string, string>,
      [{ key: 'beer', stockMilli: 12_000 }, { key: 'water' }, { key: 'laundry', stockMilli: 5_000 }],
      { stockUnit: 'bottle' },
    );
    const inv = listInventory(ctx);
    // Beer: 12 × 600 = 7,200. Water: no quantity given, so no stock. Laundry is a service: never stock.
    expect(inv.map((i) => [i.name, i.unit, i.qtyMilli, i.valueMinor])).toEqual([['Beer', 'bottle', 12_000, 720_000]]);
    const linked = db.all<{ key: string; linked: number }>('SELECT key, inventory_item_id IS NOT NULL AS linked FROM extra_items ORDER BY sort');
    expect(linked).toEqual([
      { key: 'beer', linked: 1 },
      { key: 'water', linked: 0 },
      { key: 'laundry', linked: 0 },
    ]);
    expect(db.scalar<number>("SELECT COUNT(*) FROM journal_entries WHERE event_type = 'opening_stock'", [], 0)).toBe(1);
  });
});

describe('local database from schema version 2', () => {
  it('gets the group columns, keeps its products and sales, and they behave as plain products', () => {
    const w = world('2026-12-01');
    const booking = inHouse(w);
    addExtra(w.ctx, { bookingId: booking, extraItemId: w.extra('beer'), qty: 2 });
    // Turn it back into what the previous app left on the phone.
    const step3 = MIGRATIONS.find((m) => m.version === 3)!;
    for (const [table, column] of step3.addColumns) w.db.run(`ALTER TABLE ${table} DROP COLUMN ${column}`);
    w.db.run("UPDATE meta SET value = '2' WHERE key = 'schema_version'");
    expect(w.db.all<{ name: string }>('PRAGMA table_info(extra_items)').map((c) => c.name)).not.toContain('parent_id');

    w.db.migrate();
    expect(w.db.getMeta('schema_version')).toBe(String(SCHEMA_VERSION));
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(3);
    const cols = w.db.all<{ name: string }>('PRAGMA table_info(extra_items)').map((c) => c.name);
    expect(cols).toEqual(expect.arrayContaining(['parent_id', 'is_group']));
    expect(w.db.all('SELECT DISTINCT parent_id, is_group FROM extra_items')).toEqual([{ parent_id: null, is_group: null }]);
    w.db.migrate(); // a second start changes nothing

    // All ten default products are still there, ungrouped, and the old sale is intact.
    expect(extrasMenu(w.ctx).map((x) => x.key)).toEqual(['breakfast', 'water', 'soft_drink', 'beer', 'meal', 'laundry', 'airport_pickup', 'tuk_tuk', 'tour', 'late_checkout']);
    expect(getFolio(w.ctx, booking).lines.filter((l) => l.kind === 'extra').map((l) => [l.item_key, l.gross_minor])).toEqual([['beer', 180_000]]);
    addExtra(w.ctx, { bookingId: booking, extraItemId: w.extra('beer') });
    expect(balance(w.ctx, 'rev_drinks')).toBe(-270_000);

    // And the new features work on the upgraded database.
    const { group } = softDrinks(w);
    expect(extrasMenu(w.ctx, group).map((x) => x.name)).toEqual(['Cola', 'Fanta']);
    expectBalanced(w.ctx);
  });
});
