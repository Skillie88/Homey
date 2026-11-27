import { describe, expect, it } from 'vitest';
import {
  acct,
  addExtra,
  addRide,
  addTip,
  cashSummary,
  checkIn,
  createBooking,
  dashboard,
  getFolio,
  issueCreditNote,
  issueReceipt,
  listReceipts,
  monthSummary,
  payExpense,
  payOutTips,
  platformOpenItems,
  profitAndLoss,
  recordExpense,
  recordPayout,
  setRate,
  stockLevel,
  takePayment,
  verifyReceipt,
} from '../src';
import { type World, USD, balance, balanceIn, expectBalanced, guest, revenue, stockWater, world } from './helpers';

/** Test 2 folio: 2 nights × LKR 9 000, 2 breakfasts × LKR 1 500, 4 water × LKR 150 = LKR 21 600. */
function directStay(w: World): { bookingId: string; waterItem: string } {
  const waterItem = stockWater(w);
  w.setDate('2026-12-01');
  const bookingId = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-01', checkOut: '2026-12-03' });
  checkIn(w.ctx, bookingId);
  addExtra(w.ctx, { bookingId, extraItemId: w.extra('breakfast'), qty: 2 });
  addExtra(w.ctx, { bookingId, extraItemId: w.extra('water'), qty: 4 });
  w.setDate('2026-12-03');
  return { bookingId, waterItem };
}

describe('acceptance', () => {
  it('1. Booking.com stay across month end, platform collects, payout in January', () => {
    const w = world('2026-11-20');
    const bcom = w.channel('booking_com');
    const bookingId = createBooking(w.ctx, {
      guestId: guest(w),
      roomId: w.rooms.usd,
      channelId: bcom,
      bookingRef: '4012345678',
      checkIn: '2026-11-30',
      checkOut: '2026-12-03',
      rateMinor: 3_000,
      currency: 'USD',
      commissionBps: 1500,
      paymentModel: 'platform_collects',
    });
    w.setDate('2026-11-30');
    checkIn(w.ctx, bookingId);

    const nov = monthSummary(w.ctx, '2026-11');
    const dec = monthSummary(w.ctx, '2026-12');
    expect(nov.roomNights).toBe(1);
    expect(dec.roomNights).toBe(2);
    expect(nov.earned).toBe(900_000); // USD 30 @ 300
    expect(dec.earned).toBe(1_800_000); // USD 60 @ 300

    // Commission USD 13.50 expensed, 4.50 with each night.
    const commissionUsd = w.db.scalar<number>('SELECT SUM(txn_minor) FROM journal_lines WHERE account_id = ?', [acct(w.ctx, 'exp_commission')], 0);
    expect(commissionUsd).toBe(1_350);
    expect(profitAndLoss(w.ctx, '2026-11-01', '2026-11-30').variableCosts).toBe(135_000);
    expect(profitAndLoss(w.ctx, '2026-12-01', '2026-12-31').variableCosts).toBe(270_000);

    // Nothing received in November or December; the guest owes nothing at the property.
    expect(nov.received).toBe(0);
    expect(dec.received).toBe(0);
    expect(getFolio(w.ctx, bookingId).balances).toEqual([]);

    // Booking.com owes USD 90 − 13.50 = 76.50.
    const open = platformOpenItems(w.ctx, bcom);
    expect(open).toHaveLength(1);
    expect(open[0].open).toBe(7_650);
    expect(dashboard(w.ctx, '2026-12').outstandingPlatforms).toEqual([{ channelId: bcom, name: 'Booking.com', amount: 2_295_000 }]);

    // Payout arrives in January at a different rate (310): receivable clears in USD and in LKR.
    w.setDate('2027-01-10');
    recordPayout(w.ctx, { channelId: bcom, receivedMinor: 2_371_500, items: [{ bookingId, currency: 'USD' }] });
    expect(platformOpenItems(w.ctx, bcom)).toEqual([]);
    expect(balance(w.ctx, `platform_receivable:${bcom}`)).toBe(0);
    expect(balanceIn(w.ctx, `platform_receivable:${bcom}`, 'USD')).toBe(0);
    expect(monthSummary(w.ctx, '2027-01').received).toBe(2_371_500);
    expect(balance(w.ctx, 'exp_fx')).toBe(-76_500); // FX gain: 76.50 × (310 − 300)
    expect(monthSummary(w.ctx, '2026-11').received).toBe(0);
    expect(monthSummary(w.ctx, '2026-12').received).toBe(0);
    expectBalanced(w.ctx);
  });

  it('2a. LKR folio paid with USD 70 @ 300 + LKR 600 settles exactly', () => {
    const w = world();
    const { bookingId, waterItem } = directStay(w);
    const before = { usd: balanceIn(w.ctx, 'cash_usd', 'USD'), lkr: balanceIn(w.ctx, 'cash_lkr', 'LKR') };

    const folio = getFolio(w.ctx, bookingId);
    expect(folio.charges).toEqual([{ currency: 'LKR', amount: 2_160_000 }]);
    expect(folio.balances).toEqual([{ currency: 'LKR', txn: 2_160_000, base: 2_160_000 }]);

    const result = takePayment(w.ctx, {
      bookingId,
      rates: { USD },
      tenders: [
        { amountMinor: 7_000, currency: 'USD', method: 'cash' },
        { amountMinor: 60_000, currency: 'LKR', method: 'cash' },
      ],
    });
    expect(result.paidBase).toBe(2_160_000);
    expect(result.balances).toEqual([]);
    expect(result.fx).toBe(0);
    expect(getFolio(w.ctx, bookingId).settled).toBe(true);
    expect(balance(w.ctx, 'guest_receivable', { bookingId })).toBe(0);
    expect(balanceIn(w.ctx, 'cash_usd', 'USD') - before.usd).toBe(7_000);
    expect(balanceIn(w.ctx, 'cash_lkr', 'LKR') - before.lkr).toBe(60_000);

    // Water stock down by 4, cost of sales at average cost (LKR 80 a bottle).
    expect(stockLevel(w.ctx, waterItem).qtyMilli).toBe(20_000);
    expect(balance(w.ctx, 'exp_cogs_food')).toBe(4 * 8_000);
    expect(balance(w.ctx, 'inventory')).toBe(20 * 8_000);
    expectBalanced(w.ctx);
  });

  it('2b. same payment at rate 295 leaves the shortfall as balance due', () => {
    const w = world();
    const { bookingId } = directStay(w);
    const result = takePayment(w.ctx, {
      bookingId,
      rates: { USD: 295_000_000 },
      tenders: [
        { amountMinor: 7_000, currency: 'USD', method: 'cash' },
        { amountMinor: 60_000, currency: 'LKR', method: 'cash' },
      ],
    });
    expect(result.paidBase).toBe(2_125_000);
    expect(result.balances).toEqual([{ currency: 'LKR', txn: 35_000, base: 35_000 }]);
    expect(getFolio(w.ctx, bookingId).settled).toBe(false);
    // Not written off anywhere: no FX, no discount, revenue intact, receivable still open.
    expect(balance(w.ctx, 'exp_fx')).toBe(0);
    expect(balance(w.ctx, 'rev_discounts')).toBe(0);
    expect(revenue(w.ctx)).toBe(2_160_000);
    expect(balance(w.ctx, 'guest_receivable', { bookingId })).toBe(35_000);
    expect(dashboard(w.ctx, '2026-12').outstandingGuests).toBe(35_000);
    expectBalanced(w.ctx);
  });

  it('3. tip is a liability to staff, never revenue', () => {
    const w = world();
    const { bookingId } = directStay(w);
    takePayment(w.ctx, { bookingId, tenders: [{ amountMinor: 2_160_000, currency: 'LKR', method: 'cash' }] });
    const revenueBefore = revenue(w.ctx);
    const receivedBefore = cashSummary(w.ctx, '2026-12-01', '2026-12-31').received;

    addTip(w.ctx, { bookingId, amountMinor: 100_000, currency: 'LKR', method: 'cash' });
    expect(balance(w.ctx, 'tips_payable')).toBe(-100_000);
    expect(revenue(w.ctx)).toBe(revenueBefore);
    const cash = cashSummary(w.ctx, '2026-12-01', '2026-12-31');
    expect(cash.received).toBe(receivedBefore);
    expect(cash.heldForOthers).toBe(100_000);
    expectBalanced(w.ctx);

    payOutTips(w.ctx, { amountMinor: 100_000 });
    expect(balance(w.ctx, 'tips_payable')).toBe(0);
    expect(cashSummary(w.ctx, '2026-12-01', '2026-12-31').heldForOthers).toBe(0);
    expect(revenue(w.ctx)).toBe(revenueBefore);
    expectBalanced(w.ctx);
  });

  it('4. pass-through tuk-tuk: only the commission is revenue', () => {
    const w = world();
    const { bookingId } = directStay(w);
    const revenueBefore = revenue(w.ctx);
    const owedBefore = balance(w.ctx, 'guest_receivable', { bookingId });

    addRide(w.ctx, { bookingId, extraItemId: w.extra('tuk_tuk'), fareMinor: 400_000, commissionMinor: 50_000, mode: 'pass_through' });
    expect(revenue(w.ctx) - revenueBefore).toBe(50_000);
    expect(balance(w.ctx, 'rev_rides')).toBe(-50_000);
    expect(balance(w.ctx, 'guest_receivable', { bookingId })).toBe(owedBefore);
    expect(balance(w.ctx, 'partner_payable')).toBe(0);
    expectBalanced(w.ctx);
  });

  it('5. electricity bill recorded in November, paid in December', () => {
    const w = world('2026-11-28');
    const electricity = acct(w.ctx, 'exp_electricity');
    const expenseId = recordExpense(w.ctx, { accountId: electricity, amountMinor: 1_200_000, paid: null, memo: 'CEB November' });

    expect(profitAndLoss(w.ctx, '2026-11-01', '2026-11-30').totalExpenses).toBe(1_200_000);
    expect(cashSummary(w.ctx, '2026-11-01', '2026-11-30').paid).toBe(0);
    expect(balance(w.ctx, 'supplier_payable')).toBe(-1_200_000);
    expectBalanced(w.ctx);

    w.setDate('2026-12-05');
    payExpense(w.ctx, expenseId, { method: 'cash' });
    expect(monthSummary(w.ctx, '2026-11').totalCosts).toBe(1_200_000);
    expect(monthSummary(w.ctx, '2026-11').paid).toBe(0);
    expect(monthSummary(w.ctx, '2026-12').totalCosts).toBe(0);
    expect(monthSummary(w.ctx, '2026-12').paid).toBe(1_200_000);
    expect(cashSummary(w.ctx, '2026-12-01', '2026-12-31').paidByAccount).toEqual([{ accountId: electricity, amount: 1_200_000 }]);
    expect(balance(w.ctx, 'supplier_payable')).toBe(0);
    expectBalanced(w.ctx);
  });

  it('6. receipt corrected by credit note: original untouched, numbering gapless', () => {
    const w = world();
    const { bookingId } = directStay(w);
    takePayment(w.ctx, { bookingId, tenders: [{ amountMinor: 2_160_000, currency: 'LKR', method: 'cash' }] });

    const receipt = issueReceipt(w.ctx, bookingId);
    expect([receipt.series, receipt.number]).toEqual(['A', 1]);
    const originalJson = receipt.payload_json;

    // An issue attempt that fails half-way must not burn a number.
    expect(() =>
      w.db.tx(() => {
        issueReceipt(w.ctx, bookingId);
        throw new Error('printer on fire');
      }),
    ).toThrow('printer on fire');

    // The breakfasts were charged by mistake: credit them.
    const breakfast = getFolio(w.ctx, bookingId).lines.find((l) => l.item_key === 'breakfast')!;
    const note = issueCreditNote(w.ctx, receipt.id, { reason: 'Breakfast not taken', lineIds: [breakfast.id] });
    expect(note.kind).toBe('credit_note');
    expect(note.number).toBe(2);
    expect(note.original_receipt_id).toBe(receipt.id);

    const corrected = issueReceipt(w.ctx, bookingId);
    expect(corrected.number).toBe(3);

    const all = listReceipts(w.ctx, { bookingId });
    expect(all.map((r) => r.number)).toEqual([1, 2, 3]);
    const stored = all[0];
    expect(stored.payload_json).toBe(originalJson);
    expect(stored.sha256).toBe(receipt.sha256);
    expect(verifyReceipt(stored)).toBe(true);

    // The database itself refuses to change or delete an issued receipt.
    expect(() => w.db.run("UPDATE receipts SET payload_json = '{}' WHERE id = ?", [receipt.id])).toThrow(/append-only/);
    expect(() => w.db.run('DELETE FROM receipts WHERE id = ?', [receipt.id])).toThrow(/append-only/);
    expect(() => w.db.run('DELETE FROM journal_lines')).toThrow(/append-only/);

    // Ledger effect of the credit note: breakfast revenue reversed, guest now has LKR 3 000 credit.
    expect(balance(w.ctx, 'rev_breakfast')).toBe(0);
    expect(balance(w.ctx, 'guest_receivable', { bookingId })).toBe(-300_000);
    expectBalanced(w.ctx);
  });
});

describe('acceptance 1 variant', () => {
  it('rate entered at check-in is stored on every line', () => {
    const w = world('2026-11-30');
    const bookingId = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.usd, channelId: w.channel('direct'), checkIn: '2026-11-30', checkOut: '2026-12-02' });
    setRate(w.ctx, 'USD', 305_000_000);
    checkIn(w.ctx, bookingId, { rateE6: 305_000_000 });
    const rates = w.db.all<{ fx_rate_e6: number }>("SELECT DISTINCT fx_rate_e6 FROM journal_lines WHERE currency = 'USD'");
    expect(rates).toEqual([{ fx_rate_e6: 305_000_000 }]);
    expectBalanced(w.ctx);
  });
});
