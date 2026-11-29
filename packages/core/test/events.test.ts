import { describe, expect, it } from 'vitest';
import {
  DomainError,
  acct,
  addDiscount,
  addExtra,
  addRide,
  addTax,
  bookingProfit,
  cancelBooking,
  cashSummary,
  changeStay,
  checkIn,
  collectPartnerCommission,
  commissionOwed,
  countCash,
  countStock,
  createBooking,
  dashboard,
  dueInBase,
  ensureRecurringDrafts,
  addRecurringExpense,
  confirmDraft,
  findOverlaps,
  getFolio,
  listExpenses,
  monthSummary,
  moneyBalances,
  ownerContribution,
  ownerDrawing,
  payCommission,
  payExpense,
  payOutServiceCharge,
  payPartner,
  platformOpenItems,
  profitAndLoss,
  purchaseStock,
  receiveDeposit,
  recordExpense,
  recordPayout,
  refund,
  setOpeningCash,
  settleCard,
  stockLevel,
  takePayment,
  transferMoney,
  updateProperty,
  updateTax,
  voidExpense,
  voidFolioLine,
  voidPayment,
  addInventoryItem,
  findRepeatGuest,
  rateFor,
  addSeasonalRate,
  balanceSheet,
  getRate,
  importOnlineRates,
  lastOnlineRateDate,
  setRate,
} from '../src';
import { type World, USD, balance, balanceIn, expectBalanced, guest, revenue, stockWater, world } from './helpers';

function lkrBooking(w: World, opts: { nights?: number; from?: string; channel?: string } = {}): string {
  const from = opts.from ?? '2026-12-01';
  const to = new Date(Date.parse(`${from}T00:00:00Z`) + (opts.nights ?? 2) * 86_400_000).toISOString().slice(0, 10);
  return createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel(opts.channel ?? 'direct'), checkIn: from, checkOut: to });
}

function usdBooking(w: World, opts: { channel?: string; model?: 'pay_at_property' | 'platform_collects'; from?: string; to?: string } = {}): string {
  return createBooking(w.ctx, {
    guestId: guest(w),
    roomId: w.rooms.usd,
    channelId: w.channel(opts.channel ?? 'direct'),
    checkIn: opts.from ?? '2026-12-01',
    checkOut: opts.to ?? '2026-12-03',
    paymentModel: opts.model,
  });
}

describe('event 1: deposit', () => {
  it('is a liability and money received, not revenue; applied at check-in', () => {
    const w = world('2026-11-20');
    const id = lkrBooking(w);
    receiveDeposit(w.ctx, { bookingId: id, amountMinor: 500_000, currency: 'LKR', method: 'bank' });
    expect(balance(w.ctx, 'guest_deposits', { bookingId: id })).toBe(-500_000);
    expect(balance(w.ctx, 'bank')).toBe(500_000);
    expect(revenue(w.ctx)).toBe(0);
    expect(monthSummary(w.ctx, '2026-11').received).toBe(500_000);
    expect(monthSummary(w.ctx, '2026-11').earned).toBe(0);
    expect(dashboard(w.ctx, '2026-11')).toMatchObject({ outstandingGuests: 0, advancesFromGuests: 500_000 });
    expectBalanced(w.ctx);

    w.setDate('2026-12-01');
    checkIn(w.ctx, id);
    expect(balance(w.ctx, 'guest_deposits', { bookingId: id })).toBe(0);
    expect(getFolio(w.ctx, id).balances).toEqual([{ currency: 'LKR', txn: 1_300_000, base: 1_300_000 }]);
    expect(monthSummary(w.ctx, '2026-12').received).toBe(0);
    expectBalanced(w.ctx);
  });

  it('USD deposit on an LKR bill is worth its LKR value on the day it was paid', () => {
    const w = world('2026-11-20');
    const id = lkrBooking(w);
    receiveDeposit(w.ctx, { bookingId: id, amountMinor: 2_000, currency: 'USD', method: 'cash', rateE6: 290_000_000 });
    w.setDate('2026-12-01');
    checkIn(w.ctx, id);
    expect(getFolio(w.ctx, id).balances).toEqual([{ currency: 'LKR', txn: 1_800_000 - 580_000, base: 1_220_000 }]);
    expect(balance(w.ctx, 'exp_fx')).toBe(0);
    expectBalanced(w.ctx);
  });

  it('USD deposit on a USD bill booked at another rate produces FX, not a wrong balance', () => {
    const w = world('2026-11-20');
    const id = usdBooking(w);
    receiveDeposit(w.ctx, { bookingId: id, amountMinor: 2_000, currency: 'USD', method: 'cash', rateE6: 290_000_000 });
    w.setDate('2026-12-01');
    checkIn(w.ctx, id, { rateE6: 300_000_000 });
    // USD 60 charged, USD 20 deposit applied one-for-one.
    expect(getFolio(w.ctx, id).balances).toEqual([{ currency: 'USD', txn: 4_000, base: 1_200_000 }]);
    // Deposit carried at 5 800, relieves receivable carried at 6 000: FX loss 200.
    expect(balance(w.ctx, 'exp_fx')).toBe(20_000);
    expectBalanced(w.ctx);
  });

  it('the amount shown as due equals what a payment of that amount settles', () => {
    const w = world('2026-11-20');
    const id = usdBooking(w, { channel: 'booking_com', model: 'pay_at_property' });
    receiveDeposit(w.ctx, { bookingId: id, amountMinor: 500_000, currency: 'LKR', method: 'cash' });
    w.setDate('2026-12-01');
    checkIn(w.ctx, id);
    addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast') });
    const rates = { USD: 307_000_000 };
    const due = dueInBase(getFolio(w.ctx, id), rates);
    // USD 60 + LKR 1 500; the LKR 5 000 deposit covered the breakfast and USD 11.67 at the check-in rate.
    expect(due).toBeGreaterThan(0);
    const result = takePayment(w.ctx, { bookingId: id, rates, tenders: [{ amountMinor: due, currency: 'LKR', method: 'cash' }] });
    expect(result.balances).toEqual([]);
    expect(getFolio(w.ctx, id).settled).toBe(true);
    expectBalanced(w.ctx);
  });

  it('cancellation: part kept as fee, rest refunded', () => {
    const w = world('2026-11-20');
    const id = lkrBooking(w);
    receiveDeposit(w.ctx, { bookingId: id, amountMinor: 500_000, currency: 'LKR', method: 'cash' });
    cancelBooking(w.ctx, id, { reason: 'Guest cancelled', keepDeposit: [{ currency: 'LKR', amountMinor: 200_000 }] });
    expect(balance(w.ctx, 'rev_fees')).toBe(-200_000);
    refund(w.ctx, { bookingId: id, from: 'deposit', amountMinor: 300_000, currency: 'LKR', method: 'cash', reason: 'Cancelled' });
    expect(balance(w.ctx, 'guest_deposits')).toBe(0);
    expect(cashSummary(w.ctx, '2026-11-01', '2026-11-30').received).toBe(200_000);
    expect(() => refund(w.ctx, { bookingId: id, from: 'deposit', amountMinor: 1, currency: 'LKR', method: 'cash', reason: 'x' })).toThrow(DomainError);
    expect(findOverlaps(w.ctx, w.rooms.lkr, '2026-12-01', '2026-12-03')).toEqual([]);
    expectBalanced(w.ctx);
  });
});

describe('event 2: nights', () => {
  it('pay at property: guest receivable, one entry per service date', () => {
    const w = world('2026-11-29');
    const id = lkrBooking(w, { from: '2026-11-29', nights: 4 });
    checkIn(w.ctx, id);
    expect(monthSummary(w.ctx, '2026-11').roomNights).toBe(2);
    expect(monthSummary(w.ctx, '2026-12').roomNights).toBe(2);
    expect(monthSummary(w.ctx, '2026-11').earned).toBe(1_800_000);
    expect(balance(w.ctx, 'guest_receivable', { bookingId: id })).toBe(3_600_000);
    const dates = w.db.all<{ entry_date: string }>("SELECT entry_date FROM journal_entries WHERE event_type = 'night' ORDER BY entry_date");
    expect(dates.map((d) => d.entry_date)).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02']);
    // Checking in twice changes nothing.
    checkIn(w.ctx, id);
    expect(balance(w.ctx, 'guest_receivable', { bookingId: id })).toBe(3_600_000);
    expectBalanced(w.ctx);
  });

  it('shortening a stay reverses the unstayed nights; originals stay in the journal', () => {
    const w = world('2026-12-01');
    const id = lkrBooking(w, { nights: 4 });
    checkIn(w.ctx, id);
    const before = w.db.scalar<number>('SELECT COUNT(*) FROM journal_entries', [], 0);
    changeStay(w.ctx, id, { checkOut: '2026-12-03', reason: 'Left early' });
    expect(balance(w.ctx, 'guest_receivable', { bookingId: id })).toBe(1_800_000);
    expect(monthSummary(w.ctx, '2026-12').roomNights).toBe(2);
    expect(revenue(w.ctx)).toBe(1_800_000);
    expect(w.db.scalar<number>('SELECT COUNT(*) FROM journal_entries', [], 0)).toBeGreaterThan(before);
    expect(getFolio(w.ctx, id).lines.filter((l) => l.voided)).toHaveLength(4);
    expect(getFolio(w.ctx, id).lines.filter((l) => !l.voided)).toHaveLength(2);
    expectBalanced(w.ctx);
  });

  it('warns about double bookings and prices from seasonal rates', () => {
    const w = world('2026-12-01');
    const id = lkrBooking(w, { nights: 3 });
    expect(findOverlaps(w.ctx, w.rooms.lkr, '2026-12-03', '2026-12-05').map((b) => b.id)).toEqual([id]);
    expect(findOverlaps(w.ctx, w.rooms.lkr, '2026-12-04', '2026-12-05')).toEqual([]);
    expect(findOverlaps(w.ctx, w.rooms.third, '2026-12-01', '2026-12-05')).toEqual([]);
    addSeasonalRate(w.ctx, { name: 'Peak', startDate: '2026-12-20', endDate: '2027-01-10', rateMinor: 1_500_000, currency: 'LKR' });
    expect(rateFor(w.ctx, w.rooms.lkr, '2026-12-24').rateMinor).toBe(1_500_000);
    expect(rateFor(w.ctx, w.rooms.lkr, '2026-12-10').rateMinor).toBe(900_000);
    expect(findRepeatGuest(w.ctx, { name: 'Someone', phone: '0049 151 1234567' })?.name).toBe('Anna Schmidt');
  });
});

describe('event 3: extras', () => {
  it('stock-linked extra posts cost of sales at moving average; void puts stock back', () => {
    const w = world('2026-12-01');
    const item = stockWater(w, 10, 8_000);
    purchaseStock(w.ctx, { itemId: item, qtyMilli: 10_000, totalCostMinor: 100_000, paid: 'cash' }); // avg now 90
    const id = lkrBooking(w);
    checkIn(w.ctx, id);
    const line = addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('water'), qty: 4 });
    expect(balance(w.ctx, 'exp_cogs_food')).toBe(4 * 9_000);
    expect(stockLevel(w.ctx, item)).toMatchObject({ qtyMilli: 16_000, valueMinor: 144_000, avgCostMinor: 9_000 });
    voidFolioLine(w.ctx, line, 'Wrong room');
    expect(balance(w.ctx, 'exp_cogs_food')).toBe(0);
    expect(balance(w.ctx, 'rev_drinks')).toBe(0);
    expect(stockLevel(w.ctx, item).qtyMilli).toBe(20_000);
    expect(balance(w.ctx, 'inventory')).toBe(180_000);
    expect(() => voidFolioLine(w.ctx, line, 'again')).toThrow(DomainError);
    expectBalanced(w.ctx);
  });

  it('walk-in sale without a booking is paid on the spot', () => {
    const w = world('2026-12-01');
    addExtra(w.ctx, { extraItemId: w.extra('beer'), qty: 2, paidNow: { method: 'cash' } });
    expect(balance(w.ctx, 'cash_lkr')).toBe(180_000);
    expect(balance(w.ctx, 'guest_receivable')).toBe(0);
    expect(monthSummary(w.ctx, '2026-12')).toMatchObject({ earned: 180_000, received: 180_000 });
    expect(() => addExtra(w.ctx, { extraItemId: w.extra('beer') })).toThrow(DomainError);
    expectBalanced(w.ctx);
  });
});

describe('event 4: rides', () => {
  it('mode B: fare on the bill, driver share is a liability, commission is revenue', () => {
    const w = world('2026-12-01');
    const id = lkrBooking(w);
    checkIn(w.ctx, id);
    const before = revenue(w.ctx);
    addRide(w.ctx, { bookingId: id, extraItemId: w.extra('airport_pickup'), fareMinor: 1_200_000, commissionMinor: 200_000, mode: 'we_collect' });
    expect(revenue(w.ctx) - before).toBe(200_000);
    expect(balance(w.ctx, 'partner_payable')).toBe(-1_000_000);
    expect(balance(w.ctx, 'guest_receivable', { bookingId: id })).toBe(1_800_000 + 1_200_000);
    payPartner(w.ctx, { amountMinor: 1_000_000 });
    expect(balance(w.ctx, 'partner_payable')).toBe(0);
    expect(cashSummary(w.ctx, '2026-12-01', '2026-12-31').paid).toBe(0); // pass-through is not our cost
    expect(() => payPartner(w.ctx, { amountMinor: 1 })).toThrow(DomainError);
    expectBalanced(w.ctx);
  });

  it('mode A with commission still owed by the driver', () => {
    const w = world('2026-12-01');
    addRide(w.ctx, { fareMinor: 400_000, commissionMinor: 50_000, mode: 'pass_through', commissionVia: 'owed' });
    expect(balance(w.ctx, 'partner_payable')).toBe(50_000);
    expect(balance(w.ctx, 'cash_lkr')).toBe(0);
    collectPartnerCommission(w.ctx, { amountMinor: 50_000 });
    expect(balance(w.ctx, 'partner_payable')).toBe(0);
    expect(monthSummary(w.ctx, '2026-12')).toMatchObject({ earned: 50_000, received: 50_000 });
    expectBalanced(w.ctx);
  });
});

describe('event 5 + 6: commission and payouts', () => {
  it('pay at property: commission accrues to a payable and the monthly invoice clears it', () => {
    const w = world('2026-12-01');
    const id = usdBooking(w, { channel: 'booking_com', model: 'pay_at_property' });
    checkIn(w.ctx, id);
    const bcom = w.channel('booking_com');
    expect(balance(w.ctx, 'guest_receivable', { bookingId: id })).toBe(1_800_000);
    expect(commissionOwed(w.ctx, bcom)).toEqual([{ currency: 'USD', amount: 900, base: 270_000 }]);
    expect(platformOpenItems(w.ctx, bcom)).toEqual([]);
    w.setDate('2027-01-05');
    payCommission(w.ctx, { channelId: bcom, currency: 'USD', amountMinor: 900, paidMinor: 279_000 });
    expect(commissionOwed(w.ctx, bcom)).toEqual([]);
    expect(balance(w.ctx, 'exp_fx')).toBe(9_000); // paid at 310 what was booked at 300
    expect(monthSummary(w.ctx, '2027-01').paid).toBe(279_000);
    expect(monthSummary(w.ctx, '2026-12').variableCosts).toBe(270_000);
    expectBalanced(w.ctx);
  });

  it('fixed commission amount is spread with the remainder on the last night', () => {
    const w = world('2026-12-01');
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('agoda'), checkIn: '2026-12-01', checkOut: '2026-12-04', commissionMinor: 100_000 });
    checkIn(w.ctx, id);
    const parts = w.db.all<{ base_minor: number }>('SELECT base_minor FROM journal_lines WHERE account_id = ? ORDER BY entry_date', [acct(w.ctx, 'exp_commission')]);
    expect(parts.map((p) => p.base_minor)).toEqual([33_333, 33_333, 33_334]);
    expectBalanced(w.ctx);
  });

  it('partial payout with a transfer fee', () => {
    const w = world('2026-12-01');
    const id = usdBooking(w, { channel: 'agoda', model: 'platform_collects' });
    checkIn(w.ctx, id);
    const agoda = w.channel('agoda');
    expect(platformOpenItems(w.ctx, agoda)[0].open).toBe(5_100); // 60 − 15 %
    recordPayout(w.ctx, { channelId: agoda, receivedMinor: 870_000, feeMinor: 30_000, items: [{ bookingId: id, currency: 'USD', amountMinor: 3_000 }] });
    expect(platformOpenItems(w.ctx, agoda)[0]).toMatchObject({ open: 2_100, base: 630_000 });
    expect(balance(w.ctx, 'exp_bank_fees')).toBe(30_000);
    expect(balance(w.ctx, 'exp_fx')).toBe(0);
    expect(() => recordPayout(w.ctx, { channelId: agoda, receivedMinor: 1, items: [{ bookingId: id, currency: 'USD', amountMinor: 2_101 }] })).toThrow(DomainError);
    expectBalanced(w.ctx);
  });
});

describe('event 7: checkout payment', () => {
  it('USD bill paid in USD at a lower rate books an FX loss and settles', () => {
    const w = world('2026-12-01');
    const id = usdBooking(w);
    checkIn(w.ctx, id);
    w.setDate('2026-12-03');
    const r = takePayment(w.ctx, { bookingId: id, rates: { USD: 295_000_000 }, tenders: [{ amountMinor: 6_000, currency: 'USD', method: 'cash' }] });
    expect(r.balances).toEqual([]);
    expect(r.fx).toBe(-30_000);
    expect(balance(w.ctx, 'exp_fx')).toBe(30_000);
    expect(balance(w.ctx, 'cash_usd')).toBe(1_770_000);
    expectBalanced(w.ctx);
  });

  it('USD bill paid in LKR and card; mixed-currency folio; shortfall stays in USD', () => {
    const w = world('2026-12-01');
    const id = usdBooking(w);
    checkIn(w.ctx, id);
    addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast'), qty: 2 });
    expect(getFolio(w.ctx, id).charges).toEqual([{ currency: 'USD', amount: 6_000 }, { currency: 'LKR', amount: 300_000 }]);
    // Due at 310: 3 000 + 60 × 310 = 21 600. Pays 15 000 by card + 5 050 cash: LKR part first, then USD.
    const r = takePayment(w.ctx, {
      bookingId: id,
      rates: { USD: 310_000_000 },
      tenders: [{ amountMinor: 1_500_000, currency: 'LKR', method: 'card' }, { amountMinor: 505_000, currency: 'LKR', method: 'cash' }],
    });
    // 20 050 − 3 000 = 17 050 buys USD 55.00 at 310; USD 5.00 remains.
    expect(r.balances).toEqual([{ currency: 'USD', txn: 500, base: 150_000 }]);
    expect(r.fx).toBe(55_000); // 5 500 USD cents carried at 300, paid at 310
    expect(balance(w.ctx, 'card_clearing')).toBe(1_500_000);
    expectBalanced(w.ctx);
    settleCard(w.ctx, { grossMinor: 1_500_000, feeMinor: 45_000 });
    expect(balance(w.ctx, 'card_clearing')).toBe(0);
    expect(balance(w.ctx, 'bank')).toBe(1_455_000);
    expect(monthSummary(w.ctx, '2026-12').received).toBe(2_005_000); // settlement is not a second receipt
    expectBalanced(w.ctx);
  });

  it('overpayment: change handed back, remainder kept as credit and refundable', () => {
    const w = world('2026-12-01');
    const id = lkrBooking(w);
    checkIn(w.ctx, id);
    const r = takePayment(w.ctx, { bookingId: id, changeMinor: 150_000, tenders: [{ amountMinor: 2_000_000, currency: 'LKR', method: 'cash' }] });
    expect(r.balances).toEqual([{ currency: 'LKR', txn: -50_000, base: -50_000 }]);
    expect(balance(w.ctx, 'cash_lkr')).toBe(1_850_000);
    expect(() => takePayment(w.ctx, { bookingId: id, changeMinor: 60_000, tenders: [{ amountMinor: 1, currency: 'LKR', method: 'cash' }] })).toThrow(DomainError);
    refund(w.ctx, { bookingId: id, from: 'credit', amountMinor: 50_000, currency: 'LKR', method: 'cash', reason: 'Overpaid' });
    expect(getFolio(w.ctx, id).settled).toBe(true);
    expect(monthSummary(w.ctx, '2026-12').received).toBe(1_800_000);
    expectBalanced(w.ctx);
  });

  it('a payment entered by mistake is voided, not deleted', () => {
    const w = world('2026-12-01');
    const id = lkrBooking(w);
    checkIn(w.ctx, id);
    takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: 1_800_000, currency: 'LKR', method: 'cash' }] });
    const p = getFolio(w.ctx, id).payments[0];
    expect(() => voidPayment(w.ctx, p.id, '')).toThrow(DomainError);
    voidPayment(w.ctx, p.id, 'Typed twice');
    const folio = getFolio(w.ctx, id);
    expect(folio.payments[0].voided).toBe(true);
    expect(folio.balances).toEqual([{ currency: 'LKR', txn: 1_800_000, base: 1_800_000 }]);
    expect(monthSummary(w.ctx, '2026-12').received).toBe(0);
    expect(w.db.scalar<number>('SELECT COUNT(*) FROM payments', [], 0)).toBe(1);
    expectBalanced(w.ctx);
  });

  it('card and bank tenders must be LKR; foreign tender needs a rate', () => {
    const w = world('2026-12-01');
    const id = lkrBooking(w);
    checkIn(w.ctx, id);
    expect(() => takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: 100, currency: 'USD', method: 'card' }] })).toThrow(DomainError);
    w.db.run('DELETE FROM fx_rates');
    expect(() => takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: 100, currency: 'USD', method: 'cash' }] })).toThrow(/rate/i);
  });
});

describe('event 8: service charge', () => {
  it('optional service charge is owed to staff, not revenue', () => {
    const w = world('2026-12-01');
    updateProperty(w.ctx, { service_charge_bps: 1000 });
    const id = lkrBooking(w, { nights: 1 });
    checkIn(w.ctx, id);
    expect(revenue(w.ctx)).toBe(900_000);
    expect(balance(w.ctx, 'service_charge_payable')).toBe(-90_000);
    expect(getFolio(w.ctx, id).charges).toEqual([{ currency: 'LKR', amount: 990_000 }]);
    takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: 990_000, currency: 'LKR', method: 'cash' }] });
    payOutServiceCharge(w.ctx, { amountMinor: 90_000 });
    expect(balance(w.ctx, 'service_charge_payable')).toBe(0);
    expectBalanced(w.ctx);
  });
});

describe('event 9: expenses', () => {
  it('paid now: cost and payment on the same day; void reverses both', () => {
    const w = world('2026-12-01');
    setOpeningCash(w.ctx, [{ currency: 'LKR', amountMinor: 5_000_000 }]);
    const id = recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_repairs'), amountMinor: 350_000, paid: 'cash', memo: 'Plumber' });
    expect(monthSummary(w.ctx, '2026-12')).toMatchObject({ totalCosts: 350_000, paid: 350_000, fixedCosts: 350_000 });
    voidExpense(w.ctx, id, 'Entered twice');
    expect(monthSummary(w.ctx, '2026-12')).toMatchObject({ totalCosts: 0, paid: 0 });
    expect(balance(w.ctx, 'cash_lkr')).toBe(5_000_000);
    expect(listExpenses(w.ctx)[0].status).toBe('void');
    expectBalanced(w.ctx);
  });

  it('partial payment of a bill; cannot overpay', () => {
    const w = world('2026-12-01');
    const id = recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_rent'), amountMinor: 5_000_000, paid: null });
    payExpense(w.ctx, id, { method: 'bank', amountMinor: 2_000_000 });
    expect(listExpenses(w.ctx, { unpaidOnly: true })[0].open_minor).toBe(3_000_000);
    expect(() => payExpense(w.ctx, id, { method: 'bank', amountMinor: 3_000_001 })).toThrow(DomainError);
    payExpense(w.ctx, id, { method: 'bank' });
    expect(listExpenses(w.ctx, { unpaidOnly: true })).toEqual([]);
    expectBalanced(w.ctx);
  });

  it('recurring fixed costs create one draft per month that posts only when confirmed', () => {
    const w = world('2026-12-01');
    addRecurringExpense(w.ctx, { name: 'Internet', accountId: acct(w.ctx, 'exp_internet'), amountMinor: 450_000, dayOfMonth: 5 });
    expect(ensureRecurringDrafts(w.ctx)).toBe(1);
    expect(ensureRecurringDrafts(w.ctx)).toBe(0);
    expect(monthSummary(w.ctx, '2026-12').totalCosts).toBe(0);
    expect(dashboard(w.ctx, '2026-12').breakEven.fixedCosts).toBe(450_000);
    const draft = listExpenses(w.ctx, { status: 'draft' })[0];
    expect(draft.expense_date).toBe('2026-12-05');
    // Recorded by hand while the draft is still open: counted once, not twice.
    const manual = recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_internet'), amountMinor: 455_000, paid: 'cash' });
    expect(dashboard(w.ctx, '2026-12').breakEven.fixedCosts).toBe(455_000);
    voidExpense(w.ctx, manual, 'Use the monthly draft instead');
    expect(dashboard(w.ctx, '2026-12').breakEven.fixedCosts).toBe(450_000);
    confirmDraft(w.ctx, draft.id, { amountMinor: 460_000, paid: null });
    expect(monthSummary(w.ctx, '2026-12').fixedCosts).toBe(460_000);
    expect(dashboard(w.ctx, '2026-12').breakEven.fixedCosts).toBe(460_000);
    w.setDate('2027-01-02');
    expect(ensureRecurringDrafts(w.ctx)).toBe(1);
    expectBalanced(w.ctx);
  });
});

describe('event 10: stock', () => {
  it('purchase on credit, count shortfall is shrinkage, surplus reverses it', () => {
    const w = world('2026-12-01');
    const item = addInventoryItem(w.ctx, { name: 'Beer', unit: 'bottle' });
    purchaseStock(w.ctx, { itemId: item, qtyMilli: 24_000, totalCostMinor: 1_440_000, paid: null });
    expect(balance(w.ctx, 'supplier_payable')).toBe(-1_440_000);
    expect(monthSummary(w.ctx, '2026-12').totalCosts).toBe(0); // buying stock is not yet a cost
    expect(countStock(w.ctx, { itemId: item, countedMilli: 22_000 })).toEqual({ diffMilli: -2_000, valueMinor: -120_000 });
    expect(balance(w.ctx, 'exp_shrinkage')).toBe(120_000);
    countStock(w.ctx, { itemId: item, countedMilli: 23_000 });
    expect(balance(w.ctx, 'exp_shrinkage')).toBe(60_000);
    expect(stockLevel(w.ctx, item)).toMatchObject({ qtyMilli: 23_000, valueMinor: 1_380_000 });
    expect(balance(w.ctx, 'inventory')).toBe(1_380_000);
    expectBalanced(w.ctx);
  });
});

describe('event 11: owner money', () => {
  it('drawings and contributions never touch profit', () => {
    const w = world('2026-12-01');
    ownerContribution(w.ctx, { amountMinor: 10_000_000 });
    ownerDrawing(w.ctx, { amountMinor: 2_500_000 });
    const m = monthSummary(w.ctx, '2026-12');
    expect(m).toMatchObject({ earned: 0, totalCosts: 0, netProfit: 0, received: 0, paid: 0 });
    expect(balance(w.ctx, 'owner_drawings')).toBe(2_500_000);
    expect(cashSummary(w.ctx, '2026-12-01', '2026-12-31').owner).toBe(7_500_000);
    const bs = balanceSheet(w.ctx, '2026-12-31');
    expect(bs.totalAssets).toBe(bs.totalLiabilities + bs.totalEquity);
    expectBalanced(w.ctx);
  });

  it('changing USD cash into LKR realises the rate difference; cash count shows a shortage', () => {
    const w = world('2026-12-01');
    setOpeningCash(w.ctx, [{ currency: 'USD', amountMinor: 10_000, rateE6: USD }, { currency: 'LKR', amountMinor: 1_000_000 }]);
    const cash = moneyBalances(w.ctx);
    const usd = cash.find((c) => c.key === 'cash_usd')!;
    const lkr = cash.find((c) => c.key === 'cash_lkr')!;
    transferMoney(w.ctx, { fromAccountId: usd.accountId, toAccountId: lkr.accountId, amountMinor: 5_000, receivedMinor: 1_525_000 });
    expect(balanceIn(w.ctx, 'cash_usd', 'USD')).toBe(5_000);
    expect(balance(w.ctx, 'cash_usd')).toBe(1_500_000);
    expect(balance(w.ctx, 'exp_fx')).toBe(-25_000);
    expect(monthSummary(w.ctx, '2026-12').received).toBe(0);
    expect(countCash(w.ctx, { accountId: lkr.accountId, countedMinor: 2_520_000 })).toEqual({ expectedMinor: 2_525_000, diffMinor: -5_000 });
    expect(balance(w.ctx, 'exp_cash_short')).toBe(5_000);
    expectBalanced(w.ctx);
  });
});

describe('event 12: discounts, no-show, locks', () => {
  it('discount is contra-revenue with a reason', () => {
    const w = world('2026-12-01');
    const id = lkrBooking(w);
    checkIn(w.ctx, id);
    expect(() => addDiscount(w.ctx, { bookingId: id, amountMinor: 100_000, reason: ' ' })).toThrow(DomainError);
    addDiscount(w.ctx, { bookingId: id, amountMinor: 100_000, reason: 'Returning guest' });
    expect(balance(w.ctx, 'rev_discounts')).toBe(100_000);
    expect(revenue(w.ctx)).toBe(1_700_000);
    expect(getFolio(w.ctx, id).balances[0].txn).toBe(1_700_000);
    expectBalanced(w.ctx);
  });

  it('no-show fee on a platform-collected booking is owed by the platform', () => {
    const w = world('2026-12-02');
    const id = usdBooking(w, { channel: 'agoda', model: 'platform_collects' });
    cancelBooking(w.ctx, id, { reason: 'Did not arrive', noShow: true, feeMinor: 3_000 });
    expect(balance(w.ctx, 'rev_fees')).toBe(-900_000);
    expect(platformOpenItems(w.ctx, w.channel('agoda'))[0].open).toBe(3_000);
    expect(monthSummary(w.ctx, '2026-12').roomNights).toBe(0);
    expect(() => checkIn(w.ctx, id)).toThrow(DomainError);
    expectBalanced(w.ctx);
  });

  it('a locked period refuses new entries; reversals land on the first open day', () => {
    const w = world('2026-11-28');
    const id = recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_water'), amountMinor: 80_000, paid: null });
    w.setDate('2026-12-03');
    updateProperty(w.ctx, { locked_through: '2026-11-30' });
    expect(() => recordExpense(w.ctx, { date: '2026-11-29', accountId: acct(w.ctx, 'exp_water'), amountMinor: 1, paid: null })).toThrow(/locked/i);
    voidExpense(w.ctx, id, 'Wrong meter');
    expect(monthSummary(w.ctx, '2026-11').totalCosts).toBe(80_000);
    expect(monthSummary(w.ctx, '2026-12').totalCosts).toBe(-80_000);
    expectBalanced(w.ctx);
  });
});

describe('taxes (off by default)', () => {
  it('a new property charges exactly the listed price', () => {
    const w = world('2026-12-01');
    const id = lkrBooking(w, { nights: 1 });
    checkIn(w.ctx, id);
    addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast') });
    expect(balance(w.ctx, 'taxes_payable')).toBe(0);
    expect(balance(w.ctx, 'service_charge_payable')).toBe(0);
    expect(getFolio(w.ctx, id).charges).toEqual([{ currency: 'LKR', amount: 1_050_000 }]);
    // A tax that exists but is not switched on changes nothing.
    addTax(w.ctx, { name: 'VAT', rateBps: 1800 });
    addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast') });
    expect(balance(w.ctx, 'taxes_payable')).toBe(0);
  });

  it('service charge 10 % then VAT 18 % on top (exclusive), rooms only', () => {
    const w = world('2026-12-01');
    updateProperty(w.ctx, { service_charge_bps: 1000 });
    addTax(w.ctx, { name: 'VAT', rateBps: 1800, appliesTo: 'rooms', onServiceCharge: true, enabled: true });
    const id = lkrBooking(w, { nights: 1 });
    checkIn(w.ctx, id);
    // 9 000 + 900 SC + 18 % × 9 900 = 1 782 → 11 682
    expect(getFolio(w.ctx, id).charges).toEqual([{ currency: 'LKR', amount: 1_168_200 }]);
    expect(revenue(w.ctx)).toBe(900_000);
    expect(balance(w.ctx, 'taxes_payable')).toBe(-178_200);
    addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast') });
    expect(balance(w.ctx, 'taxes_payable')).toBe(-178_200); // extras not taxed by this tax
    expectBalanced(w.ctx);
  });

  it('inclusive tax is taken out of the listed price; switching it off again stops it', () => {
    const w = world('2026-12-01');
    const tax = addTax(w.ctx, { name: 'VAT', rateBps: 1800, inclusive: true, enabled: true });
    const id = lkrBooking(w, { nights: 1 });
    checkIn(w.ctx, id);
    expect(getFolio(w.ctx, id).charges).toEqual([{ currency: 'LKR', amount: 900_000 }]);
    expect(revenue(w.ctx)).toBe(762_712);
    expect(balance(w.ctx, 'taxes_payable')).toBe(-137_288);
    updateTax(w.ctx, tax, { enabled: 0 });
    addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast') });
    expect(balance(w.ctx, 'taxes_payable')).toBe(-137_288);
    expectBalanced(w.ctx);
  });
});

describe('dashboard', () => {
  it('occupancy, average rate, RevPAR, channel mix, extras margin, break-even, profit per booking', () => {
    const w = world('2026-12-01');
    stockWater(w, 24, 8_000);
    const direct = lkrBooking(w, { nights: 3 }); // 27 000
    const ota = usdBooking(w, { channel: 'booking_com', model: 'platform_collects', to: '2026-12-04' }); // 3 × 9 000 = 27 000, commission 4 050
    checkIn(w.ctx, direct);
    checkIn(w.ctx, ota);
    addExtra(w.ctx, { bookingId: direct, extraItemId: w.extra('water'), qty: 4 }); // 600 revenue, 320 cost
    addExtra(w.ctx, { bookingId: direct, extraItemId: w.extra('breakfast'), qty: 2 }); // 3 000 revenue, est. cost 1 200
    recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_wages'), amountMinor: 6_000_000, paid: null }); // fixed 60 000
    recordExpense(w.ctx, { accountId: acct(w.ctx, 'exp_electricity'), amountMinor: 600_000, paid: 'cash' }); // variable 6 000

    // On 1 December only tonight counts as earned; the rest of the stay is "upcoming".
    const soFar = dashboard(w.ctx, '2026-12');
    expect(soFar).toMatchObject({ roomNights: 2, availableNights: 3, earned: 1_800_000 + 360_000, upcoming: 3_600_000 });
    // Outstanding is what the guest owes on the whole posted stay, not only up to today.
    expect(soFar.outstandingGuests).toBe(2_700_000 + 360_000);
    expect(soFar.advancesFromGuests).toBe(0);

    w.setDate('2026-12-31');
    const d = dashboard(w.ctx, '2026-12');
    expect(d.upcoming).toBe(0);
    expect(d.roomNights).toBe(6);
    expect(d.availableNights).toBe(93);
    expect(d.occupancyBps).toBe(645); // 6 / 93
    expect(d.roomsRevenue).toBe(5_400_000);
    expect(d.adr).toBe(900_000);
    expect(d.revpar).toBe(58_065);
    expect(d.earned).toBe(5_760_000);
    expect(d.fixedCosts).toBe(6_000_000);
    expect(d.variableCosts).toBe(405_000 + 32_000 + 600_000);
    expect(d.netProfit).toBe(5_760_000 - 6_000_000 - 1_037_000);
    expect(d.received).toBe(0);
    expect(d.unpaidBills).toBe(6_000_000);
    expect(d.outstandingGuests).toBe(2_700_000 + 360_000);

    const water = d.extras.find((e) => e.key === 'water')!;
    expect(water).toMatchObject({ qtyMilli: 4_000, revenue: 60_000, cost: 32_000, estimatedCost: 0, margin: 28_000 });
    const breakfast = d.extras.find((e) => e.key === 'breakfast')!;
    expect(breakfast).toMatchObject({ revenue: 300_000, cost: 0, estimatedCost: 120_000, margin: 180_000 });

    const bcom = d.channels.find((c) => c.key === 'booking_com')!;
    expect(bcom).toMatchObject({ nights: 3, revenue: 2_700_000, commission: 405_000, net: 2_295_000 });
    expect(d.channels.find((c) => c.key === 'direct')).toMatchObject({ nights: 3, revenue: 3_060_000, commission: 0, net: 3_060_000 });

    // Break-even: fixed 60 000 ÷ contribution per night ((57 600 − 10 370) ÷ 6 = 7 871.67) → 8 nights.
    expect(d.breakEven).toMatchObject({ fixedCosts: 6_000_000, contributionPerNight: 787_167, nightsNeeded: 8, nightsSold: 6 });

    const profit = bookingProfit(w.ctx, '2026-12');
    const pd = profit.find((p) => p.bookingId === direct)!;
    // The electricity bill of 6 000 is spread by nights: 3 000 for each stay (utilities.ts).
    expect(pd).toMatchObject({ nights: 3, revenue: 3_060_000, commission: 0, extrasCost: 32_000 + 120_000, utilities: 300_000, contribution: 2_608_000, fixedShare: 3_000_000, profit: -392_000 });
    const po = profit.find((p) => p.bookingId === ota)!;
    expect(po).toMatchObject({ revenue: 2_700_000, commission: 405_000, utilities: 300_000, contribution: 1_995_000, fixedShare: 3_000_000 });

    expect(d.previous.earned).toBe(0);
    expect(dashboard(w.ctx, '2027-12').lastYear.earned).toBe(5_760_000);
    expect(profitAndLoss(w.ctx, '2026-12-01', '2026-12-31').net).toBe(d.netProfit);
    expectBalanced(w.ctx);
  });
});

describe('daily rates from the website', () => {
  it('fills in days, keeps a typed rate, updates an earlier fetched one', () => {
    const w = world('2026-11-10');
    setRate(w.ctx, 'USD', 305_000_000, '2026-11-08'); // typed by the owner
    expect(lastOnlineRateDate(w.ctx)).toBeNull();
    const added = importOnlineRates(w.ctx, [
      { date: '2026-11-07', currency: 'USD', rateE6: 301_100_000 },
      { date: '2026-11-08', currency: 'USD', rateE6: 302_200_000 }, // owner's own rate stays
      { date: '2026-11-09', currency: 'USD', rateE6: 303_300_000 },
      { date: '2026-11-09', currency: 'EUR', rateE6: 331_000_000 },
      { date: '2026-11-09', currency: 'LKR', rateE6: 1_000_000 }, // ignored
      { date: 'yesterday', currency: 'USD', rateE6: 300_000_000 }, // ignored
      { date: '2026-11-09', currency: 'USD', rateE6: -5 }, // ignored
    ]);
    expect(added).toBe(3);
    expect(getRate(w.ctx, 'USD', '2026-11-07')).toBe(301_100_000);
    expect(getRate(w.ctx, 'USD', '2026-11-08')).toBe(305_000_000);
    expect(getRate(w.ctx, 'USD', '2026-11-09')).toBe(303_300_000);
    expect(lastOnlineRateDate(w.ctx)).toBe('2026-11-09');
    // A payment dated back uses the rate of its own day.
    expect(getRate(w.ctx, 'EUR', '2026-11-09')).toBe(331_000_000);
    // The provider corrected a day: fetched rates follow, the same list again changes nothing.
    expect(importOnlineRates(w.ctx, [{ date: '2026-11-09', currency: 'USD', rateE6: 303_900_000 }])).toBe(1);
    expect(importOnlineRates(w.ctx, [{ date: '2026-11-09', currency: 'USD', rateE6: 303_900_000 }])).toBe(0);
    expect(getRate(w.ctx, 'USD', '2026-11-09')).toBe(303_900_000);
    // Today's rate was typed when the property was set up, so that one still counts today.
    expect(getRate(w.ctx, 'USD')).toBe(USD);
  });
});
