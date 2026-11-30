import { describe, expect, it } from 'vitest';
import {
  DomainError,
  acct,
  addExtraItem,
  addInventoryItem,
  cancelSale,
  checkIn,
  correctSale,
  correctionTenders,
  createBooking,
  dashboard,
  extrasPerformance,
  getFolio,
  getSale,
  issueReceipt,
  issueSaleReceipt,
  linkStock,
  listInventory,
  listSales,
  monthSummary,
  profitAndLoss,
  purchaseStock,
  renderReceiptText,
  saleReceipt,
  sellBasket,
  startStock,
  stockFigure,
  stockLevel,
  takePayment,
  trialBalance,
  updateExtraItem,
  updateProperty,
  type ReceiptPayload,
} from '../src';
import { type World, balance, balanceIn, expectBalanced, guest, world } from './helpers';

const DAY = '2026-11-01';

/** Cola (LKR 300, costs 180, 24 in stock) and Fanta (LKR 250, costs 150, 12 in stock), both drinks. */
function drinks(w: World) {
  const cola = addExtraItem(w.ctx, { name: 'Cola', icon: 'soft_drink', priceMinor: 30_000, estCostMinor: 18_000, revenueAccountKey: 'rev_drinks', cogsAccountKey: 'exp_cogs_food' });
  const fanta = addExtraItem(w.ctx, { name: 'Fanta', icon: 'soft_drink', priceMinor: 25_000, estCostMinor: 15_000, revenueAccountKey: 'rev_drinks', cogsAccountKey: 'exp_cogs_food' });
  const colaStock = startStock(w.ctx, cola, 24_000);
  const fantaStock = startStock(w.ctx, fanta, 12_000);
  return { cola, fanta, colaStock, fantaStock };
}

const basket = (d: ReturnType<typeof drinks>) => [
  { extraItemId: d.cola, qty: 2 },
  { extraItemId: d.fanta, qty: 1 },
];
const cash = (rupees: number) => ({ amountMinor: rupees * 100, currency: 'LKR', method: 'cash' as const });
const earnings = (w: World, key: string) => 0 - balance(w.ctx, key);
const pieces = (w: World, stockId: string) => stockLevel(w.ctx, stockId).qtyMilli / 1000;

describe('walk-in basket sale', () => {
  it('2 Cola + 1 Fanta paid with 1,000: 850 product earnings, 150 tip, stock 2 and 1 down', () => {
    const w = world(DAY);
    const d = drinks(w);
    const sale = sellBasket(w.ctx, { lines: basket(d), tenders: [cash(1_000)] });

    expect(sale).toMatchObject({ dueBase: 85_000, paidBase: 100_000, tip: 15_000 });
    expect(earnings(w, 'rev_drinks')).toBe(85_000);
    expect(earnings(w, 'rev_tips')).toBe(15_000);
    expect(balance(w.ctx, 'cash_lkr')).toBe(100_000);
    expect(pieces(w, d.colaStock)).toBe(22);
    expect(pieces(w, d.fantaStock)).toBe(11);
    // Cost of sales at the starting cost: 2 × 180 + 150.
    expect(balance(w.ctx, 'exp_cogs_food')).toBe(51_000);
    // Tips are not product earnings: the products page counts 600 + 250.
    expect(extrasPerformance(w.ctx, DAY, DAY).map((e) => [e.name, e.revenue])).toEqual([
      ['Cola', 60_000],
      ['Fanta', 25_000],
    ]);
    // One entry for the whole basket.
    expect(w.db.scalar<number>("SELECT COUNT(*) FROM journal_entries WHERE event_type = 'sale'", [], 0)).toBe(1);
    expectBalanced(w.ctx);

    const [listed] = listSales(w.ctx, DAY);
    expect(listed).toMatchObject({ id: sale.saleId, totalBase: 85_000, tip: 15_000, live: true, time: '11:30' });
    expect(listed.lines.map((l) => [l.name, l.qtyMilli])).toEqual([
      ['Cola', 2_000],
      ['Fanta', 1_000],
    ]);

    const receipt = JSON.parse(issueSaleReceipt(w.ctx, sale.saleId).payload_json) as ReceiptPayload;
    expect(receipt.lines.map((l) => [l.name, l.qtyMilli, l.grossMinor])).toEqual([
      ['Cola', 2_000, 60_000],
      ['Fanta', 1_000, 25_000],
    ]);
    expect(receipt.totals).toEqual([{ currency: 'LKR', subtotal: 85_000, serviceCharge: 0, tax: 0, total: 85_000 }]);
    expect(receipt.payments.map((p) => [p.method, p.amountMinor])).toEqual([['cash', 100_000]]);
    expect(receipt.tip).toBe(15_000);
    const text = renderReceiptText(receipt);
    expect(text).toMatch(/2 x Cola\s+LKR 600\.00/);
    expect(text).toMatch(/Fanta\s+LKR 250\.00/);
    expect(text).toMatch(/Total\s+LKR 850\.00/);
    expect(text).toMatch(/Payment \(Cash\)\s+LKR 1,000\.00/);
    expect(text).toMatch(/Tip\s+LKR 150\.00/);
    expect(text).not.toMatch(/staying/);
  });

  it('paid with exactly 850: no tip', () => {
    const w = world(DAY);
    const d = drinks(w);
    const sale = sellBasket(w.ctx, { lines: basket(d), tenders: [cash(850)] });
    expect(sale.tip).toBe(0);
    expect(earnings(w, 'rev_drinks')).toBe(85_000);
    expect(earnings(w, 'rev_tips')).toBe(0);
    expect(w.db.get('SELECT id FROM accounts WHERE id = ?', [acct(w.ctx, 'rev_tips')])).toBeUndefined();
    expect(balance(w.ctx, 'cash_lkr')).toBe(85_000);
    expect(JSON.parse(issueSaleReceipt(w.ctx, sale.saleId).payload_json).tip).toBeUndefined();
    expectBalanced(w.ctx);
  });

  it('less than the total is refused and books nothing', () => {
    const w = world(DAY);
    const d = drinks(w);
    expect(() => sellBasket(w.ctx, { lines: basket(d), tenders: [cash(800)] })).toThrow(DomainError);
    expect(listSales(w.ctx, DAY)).toEqual([]);
    expect(pieces(w, d.colaStock)).toBe(24);
    expectBalanced(w.ctx);
  });

  it('a tip in two currencies is what is left after converting at the payment rate', () => {
    const w = world(DAY);
    const d = drinks(w);
    // USD 2.00 at 310 (typed on the payment step, stored rate is 300) = 620, + LKR 300 = 920 for 850.
    const sale = sellBasket(w.ctx, { lines: basket(d), tenders: [{ amountMinor: 200, currency: 'USD', method: 'cash' }, cash(300)], rates: { USD: 310_000_000 } });
    expect(sale).toMatchObject({ dueBase: 85_000, paidBase: 92_000, tip: 7_000 });
    expect(earnings(w, 'rev_tips')).toBe(7_000);
    expect(balanceIn(w.ctx, 'cash_usd', 'USD')).toBe(200);
    expect(balance(w.ctx, 'cash_usd')).toBe(62_000);
    expect(balance(w.ctx, 'cash_lkr')).toBe(30_000);
    expectBalanced(w.ctx);
  });

  it('a changed sale keeps the time of the sale, not the time of the change', () => {
    const w = world(DAY);
    const d = drinks(w);
    // Sold at 11:30 on the property's clock (06:00 UTC); the change is booked at 17:30.
    const first = sellBasket(w.ctx, { lines: basket(d), tenders: [cash(1_000)] });
    w.ctx.now = () => '2026-11-01T12:00:00.000Z';
    const soldTime = getSale(w.ctx, first.saleId).time;
    const next = correctSale(w.ctx, first.saleId, { lines: [{ extraItemId: d.cola, qty: 1 }] });
    expect(soldTime).toBe('11:30');
    expect(getSale(w.ctx, next).time).toBe('11:30');
    // And again: a sale changed twice still has the time of the first.
    const again = correctSale(w.ctx, next, { lines: [{ extraItemId: d.fanta, qty: 1 }] });
    expect(listSales(w.ctx, DAY).map((s) => [s.id, s.time])).toEqual([[again, soldTime]]);
  });

  it('changed afterwards to 1 Cola: one Cola back in stock, earnings 550, 300 handed back, tip kept', () => {
    const w = world(DAY);
    const d = drinks(w);
    const first = sellBasket(w.ctx, { lines: basket(d), tenders: [cash(1_000)] });
    const given = issueSaleReceipt(w.ctx, first.saleId);

    const next = correctSale(w.ctx, first.saleId, { lines: [{ extraItemId: d.cola, qty: 1 }, { extraItemId: d.fanta, qty: 1 }] });

    expect(pieces(w, d.colaStock)).toBe(23);
    expect(pieces(w, d.fantaStock)).toBe(11);
    expect(earnings(w, 'rev_drinks')).toBe(55_000);
    expect(earnings(w, 'rev_tips')).toBe(15_000);
    expect(balance(w.ctx, 'cash_lkr')).toBe(70_000);
    expect(balance(w.ctx, 'exp_cogs_food')).toBe(33_000);
    expect(getSale(w.ctx, first.saleId).live).toBe(false);
    expect(listSales(w.ctx, DAY).map((s) => [s.id, s.totalBase, s.paidBase, s.tip])).toEqual([[next, 55_000, 70_000, 15_000]]);
    // Reversing entry, never an edit; and the receipt that was given is credited.
    expect(w.db.scalar<number>("SELECT COUNT(*) FROM journal_entries WHERE reverses_entry_id = ? AND event_type = 'sale_reversal'", [first.saleId], 0)).toBe(1);
    expect(w.db.get('SELECT id FROM receipts WHERE original_receipt_id = ?', [given.id])).toBeTruthy();
    expect(saleReceipt(w.ctx, first.saleId)).toBeNull();
    const logged = w.db.get<{ detail_json: string }>("SELECT detail_json FROM audit_log WHERE action = 'correct_sale' AND entity_id = ?", [next]);
    expect(JSON.parse(logged!.detail_json).from).toBe(first.saleId);
    expectBalanced(w.ctx);
  });

  it('changed afterwards to add a Fanta that was not on it: Fanta at today’s price, stock down, payment follows', () => {
    const w = world(DAY);
    const d = drinks(w);
    const first = sellBasket(w.ctx, { lines: [{ extraItemId: d.cola, qty: 1 }], tenders: [cash(400)] });
    // Both prices went up after the sale: the Cola that was sold keeps 300, the new Fanta takes today's 280.
    updateExtraItem(w.ctx, d.cola, { price_minor: 35_000 });
    updateExtraItem(w.ctx, d.fanta, { price_minor: 28_000 });
    const lines = [{ extraItemId: d.cola, qty: 1 }, { extraItemId: d.fanta, qty: 1 }];
    // The screen's payment until the owner types one: the tip of 100 stays, 280 is added.
    expect(correctionTenders(w.ctx, first.saleId, lines)).toEqual([cash(680)]);

    const next = correctSale(w.ctx, first.saleId, { lines });

    const sale = getSale(w.ctx, next);
    expect(sale.lines.map((l) => [l.name, l.qtyMilli, l.unitPriceMinor, l.grossMinor])).toEqual([
      ['Cola', 1_000, 30_000, 30_000],
      ['Fanta', 1_000, 28_000, 28_000],
    ]);
    expect(sale).toMatchObject({ totalBase: 58_000, paidBase: 68_000, tip: 10_000, live: true });
    expect(pieces(w, d.colaStock)).toBe(23);
    expect(pieces(w, d.fantaStock)).toBe(11);
    expect(earnings(w, 'rev_drinks')).toBe(58_000);
    expect(earnings(w, 'rev_tips')).toBe(10_000);
    expect(balance(w.ctx, 'cash_lkr')).toBe(68_000);
    expect(balance(w.ctx, 'exp_cogs_food')).toBe(33_000);
    expect(getSale(w.ctx, first.saleId).live).toBe(false);
    expect(w.db.scalar<number>("SELECT COUNT(*) FROM journal_entries WHERE reverses_entry_id = ? AND event_type = 'sale_reversal'", [first.saleId], 0)).toBe(1);
    expect(listSales(w.ctx, DAY).map((s) => s.id)).toEqual([next]);
    expectBalanced(w.ctx);
  });

  it('a change of payment method moves the money, nothing else', () => {
    const w = world(DAY);
    const d = drinks(w);
    const first = sellBasket(w.ctx, { lines: basket(d), tenders: [cash(850)] });
    correctSale(w.ctx, first.saleId, { lines: basket(d), tenders: [{ amountMinor: 85_000, currency: 'LKR', method: 'card' }] });
    expect(balance(w.ctx, 'cash_lkr')).toBe(0);
    expect(balance(w.ctx, 'card_clearing')).toBe(85_000);
    expect(earnings(w, 'rev_drinks')).toBe(85_000);
    expect(pieces(w, d.colaStock)).toBe(22);
    expectBalanced(w.ctx);
  });

  it('cancelled: no residue on any account and the full stock back', () => {
    const w = world(DAY);
    const d = drinks(w);
    const before = trialBalance(w.ctx).rows.map((r) => [r.key, r.balance]);
    const sale = sellBasket(w.ctx, { lines: basket(d), tenders: [cash(1_000)] });
    cancelSale(w.ctx, sale.saleId);

    const after = trialBalance(w.ctx).rows.filter((r) => r.key !== 'rev_tips').map((r) => [r.key, r.balance]);
    expect(after).toEqual(before);
    expect(balance(w.ctx, 'rev_tips')).toBe(0);
    expect(pieces(w, d.colaStock)).toBe(24);
    expect(pieces(w, d.fantaStock)).toBe(12);
    expect(listSales(w.ctx, DAY)).toEqual([]);
    expect(() => cancelSale(w.ctx, sale.saleId)).toThrow(/already_void/);
    expect(w.db.get("SELECT id FROM audit_log WHERE action = 'cancel_sale' AND entity_id = ?", [sale.saleId])).toBeTruthy();
    expectBalanced(w.ctx);
  });

  it('a sale in a closed period cannot be changed or cancelled', () => {
    const w = world(DAY);
    const d = drinks(w);
    const sale = sellBasket(w.ctx, { lines: basket(d), tenders: [cash(850)] });
    w.setDate('2026-12-05');
    updateProperty(w.ctx, { locked_through: '2026-11-30' });
    expect(getSale(w.ctx, sale.saleId).locked).toBe(true);
    expect(() => correctSale(w.ctx, sale.saleId, { lines: [{ extraItemId: d.cola, qty: 1 }] })).toThrow(/period_locked/);
    expect(() => cancelSale(w.ctx, sale.saleId)).toThrow(/period_locked/);
    expect(getSale(w.ctx, sale.saleId).live).toBe(true);
    expectBalanced(w.ctx);
  });
});

describe('tip at a guest checkout', () => {
  function stayed(w: World): string {
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: DAY, checkOut: '2026-11-02' });
    checkIn(w.ctx, id);
    return id;
  }

  it('500 above what is due is a 500 tip, the bill is settled', () => {
    const w = world(DAY);
    const id = stayed(w); // one night at LKR 9,000
    const r = takePayment(w.ctx, { bookingId: id, tenders: [cash(9_500)], overpaidAsTip: true });
    expect(r.tip).toBe(50_000);
    expect(getFolio(w.ctx, id).settled).toBe(true);
    expect(earnings(w, 'rev_rooms')).toBe(900_000);
    expect(earnings(w, 'rev_tips')).toBe(50_000);
    expect(balance(w.ctx, 'cash_lkr')).toBe(950_000);
    const receipt = JSON.parse(issueReceipt(w.ctx, id).payload_json) as ReceiptPayload;
    expect(receipt.tip).toBe(50_000);
    expect(renderReceiptText(receipt)).toMatch(/Tip\s+LKR 500\.00/);
    expectBalanced(w.ctx);
  });

  it('paid exactly: no tip, as before', () => {
    const w = world(DAY);
    const id = stayed(w);
    expect(takePayment(w.ctx, { bookingId: id, tenders: [cash(9_000)], overpaidAsTip: true }).tip).toBe(0);
    expect(earnings(w, 'rev_tips')).toBe(0);
    expect(getFolio(w.ctx, id).settled).toBe(true);
    expectBalanced(w.ctx);
  });

  it('USD 30 at 305 + LKR 500 for 9,000 due: 650 tip', () => {
    const w = world(DAY);
    const id = stayed(w);
    const r = takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: 3_000, currency: 'USD', method: 'cash' }, cash(500)], rates: { USD: 305_000_000 }, overpaidAsTip: true });
    // 30 × 305 = 9,150 + 500 = 9,650; 9,650 − 9,000 = 650.
    expect(r.tip).toBe(65_000);
    expect(getFolio(w.ctx, id).settled).toBe(true);
    expectBalanced(w.ctx);
  });
});

describe('month figures', () => {
  it('show tips on their own line, inside what was earned', () => {
    const w = world(DAY);
    const d = drinks(w);
    sellBasket(w.ctx, { lines: basket(d), tenders: [cash(1_000)] });
    const m = monthSummary(w.ctx, '2026-11');
    expect(m.tips).toBe(15_000);
    expect(m.earned).toBe(100_000);
    expect(dashboard(w.ctx, '2026-11').tips).toBe(15_000);
    const pnl = profitAndLoss(w.ctx, '2026-11-01', '2026-11-30');
    expect(pnl.revenue.map((r) => [r.key, r.amount])).toEqual([
      ['rev_drinks', 85_000],
      ['rev_tips', 15_000],
    ]);
  });
});

describe('stock as two numbers', () => {
  it('now / at last refill: bought 24, sold 7 → 17 / 24; bought 12 more → 29 / 29', () => {
    const w = world(DAY);
    const cola = addExtraItem(w.ctx, { name: 'Cola', icon: 'soft_drink', priceMinor: 30_000, revenueAccountKey: 'rev_drinks' });
    const stock = addInventoryItem(w.ctx, { name: 'Cola', unit: 'pcs' });
    const item = () => listInventory(w.ctx).find((i) => i.id === stock)!;
    linkStock(w.ctx, cola, stock);
    expect(stockFigure(item())).toBe('0');
    purchaseStock(w.ctx, { itemId: stock, qtyMilli: 24_000, totalCostMinor: 432_000, paid: 'cash' });
    expect(stockFigure(item())).toBe('24 / 24');
    sellBasket(w.ctx, { lines: [{ extraItemId: cola, qty: 7 }], tenders: [cash(2_100)] });
    expect(item()).toMatchObject({ qtyMilli: 17_000, refillMilli: 24_000 });
    expect(stockFigure(item())).toBe('17 / 24');
    purchaseStock(w.ctx, { itemId: stock, qtyMilli: 12_000, totalCostMinor: 216_000, paid: 'cash' });
    expect(stockFigure(item())).toBe('29 / 29');
    expectBalanced(w.ctx);
  });
});
