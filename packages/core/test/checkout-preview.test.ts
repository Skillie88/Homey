import { describe, expect, it } from 'vitest';
import {
  type Tender,
  addDiscount,
  addExtra,
  checkIn,
  createBooking,
  getFolio,
  issueReceipt,
  previewCheckout,
  receiveDeposit,
  setGuestTax,
  stayGross,
  takePayment,
  updateProperty,
} from '../src';
import { type World, USD, balance, expectBalanced, guest, world } from './helpers';

/** The tester's set-up: tax 18 % on top of the prices, service charge 10 % (tax not on the service charge). */
function taxed(inclusive = false): World {
  const w = world('2026-11-01');
  setGuestTax(w.ctx, { rateBps: 1800, inclusive, name: 'VAT' });
  updateProperty(w.ctx, { service_charge_bps: 1000 });
  return w;
}

function stay(w: World, opts: { room?: 'lkr' | 'usd'; rate?: number } = {}): string {
  const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms[opts.room ?? 'lkr'], channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-03', rateMinor: opts.rate ?? 1_000_000 });
  checkIn(w.ctx, id);
  addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast') });
  return id;
}

/** What the checkout screen does on "Confirm": the discount, then the payment with overpaid as tip. */
function checkout(w: World, id: string, discountMinor: number, tenders: Tender[], rates: Record<string, number> = {}) {
  if (discountMinor > 0) addDiscount(w.ctx, { bookingId: id, amountMinor: discountMinor, reason: 'Long stay' });
  const paid = takePayment(w.ctx, { bookingId: id, tenders, rates, overpaidAsTip: true });
  const receipt = JSON.parse(issueReceipt(w.ctx, id).payload_json) as { totals: Array<{ currency: string; total: number }>; tip?: number };
  return { paid, receipt };
}

describe('checkout preview: the screen shows what the core posts', () => {
  it('discount 1,000 with tax 18 % on top and service 10 %: to pay 26,240, no tip', () => {
    const w = taxed();
    const id = stay(w);
    expect(previewCheckout(w.ctx, id).due).toBe(2_752_000);
    const preview = previewCheckout(w.ctx, id, { discountMinor: 100_000 });
    expect(preview.discount).toEqual({ currency: 'LKR', gross: -128_000 });
    expect(preview.due).toBe(2_624_000);
    // "Rest in LKR" fills exactly what is due: settled, no tip.
    const tenders = [{ amountMinor: preview.due, currency: 'LKR', method: 'cash' as const }];
    expect(previewCheckout(w.ctx, id, { discountMinor: 100_000, tenders })).toMatchObject({ paid: 2_624_000, remaining: 0, tip: 0 });
    const { paid, receipt } = checkout(w, id, 100_000, tenders);
    expect(paid.tip).toBe(0);
    expect(receipt.totals).toEqual([expect.objectContaining({ currency: 'LKR', total: 2_624_000 })]);
    expect(receipt.tip).toBeUndefined();
    expect(getFolio(w.ctx, id).settled).toBe(true);
    expect(balance(w.ctx, 'rev_tips')).toBe(0);
    expectBalanced(w.ctx);
  });

  it('taxes inside the prices: the discount carries no tax on top, and the preview follows', () => {
    const w = taxed(true);
    const id = stay(w);
    const before = previewCheckout(w.ctx, id).due;
    const preview = previewCheckout(w.ctx, id, { discountMinor: 100_000 });
    expect(before - preview.due).toBe(-(preview.discount?.gross ?? 0));
    const { paid, receipt } = checkout(w, id, 100_000, [{ amountMinor: preview.due, currency: 'LKR', method: 'cash' }]);
    expect(paid.tip).toBe(0);
    expect(receipt.totals[0].total).toBe(preview.due);
    expectBalanced(w.ctx);
  });

  it('taxes off: the discount is the amount typed', () => {
    const w = world('2026-11-01');
    const id = stay(w);
    const preview = previewCheckout(w.ctx, id, { discountMinor: 100_000 });
    expect(preview.discount?.gross).toBe(-100_000);
    expect(preview.due).toBe(2 * 900_000 + 150_000 - 100_000 + (1_000_000 - 900_000) * 2);
    const { paid, receipt } = checkout(w, id, 100_000, [{ amountMinor: preview.due, currency: 'LKR', method: 'cash' }]);
    expect(paid.tip).toBe(0);
    expect(receipt.totals[0].total).toBe(preview.due);
    expectBalanced(w.ctx);
  });

  it('a dollar stay with a dollar discount, paid in dollars at another rate: the preview is the bill', () => {
    const w = taxed();
    const id = stay(w, { room: 'usd', rate: 4_550 });
    const rates = { USD: 305_000_000 };
    const preview = previewCheckout(w.ctx, id, { discountMinor: 500, rates });
    expect(preview.discount?.currency).toBe('USD');
    expect(preview.discount?.gross).toBe(-640);
    // Paid in rupees exactly what the screen says is due: settled, no tip.
    const tenders = [{ amountMinor: preview.due, currency: 'LKR', method: 'cash' as const }];
    expect(previewCheckout(w.ctx, id, { discountMinor: 500, tenders, rates })).toMatchObject({ remaining: 0, tip: 0 });
    addDiscount(w.ctx, { bookingId: id, amountMinor: 500, reason: 'Long stay' });
    const paid = takePayment(w.ctx, { bookingId: id, tenders, rates, overpaidAsTip: true });
    expect(paid.tip).toBe(0);
    expect(paid.balances).toEqual([]);
    expectBalanced(w.ctx);
  });

  it('a deposit is taken off first, as at the real payment; paying more than due is the tip the screen shows', () => {
    const w = taxed();
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-03', rateMinor: 1_000_000 });
    receiveDeposit(w.ctx, { bookingId: id, amountMinor: 5_000, currency: 'USD', method: 'cash' });
    checkIn(w.ctx, id);
    const preview = previewCheckout(w.ctx, id, { discountMinor: 100_000, tenders: [{ amountMinor: 3_000_000, currency: 'LKR', method: 'cash' }] });
    expect(preview.due).toBe(2 * 1_280_000 - 128_000 - 5_000 * (USD / 1_000_000));
    addDiscount(w.ctx, { bookingId: id, amountMinor: 100_000, reason: 'x' });
    const paid = takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: 3_000_000, currency: 'LKR', method: 'cash' }], overpaidAsTip: true });
    expect(paid.tip).toBe(preview.tip);
    expect(preview.remaining).toBe(-preview.tip);
    expectBalanced(w.ctx);
  });

  it('the stay price on the booking form is what check-in posts', () => {
    const w = taxed();
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-03', rateMinor: 1_000_000 });
    expect(stayGross(w.ctx, 1_000_000, 2)).toBe(2_560_000);
    checkIn(w.ctx, id);
    expect(getFolio(w.ctx, id).charges).toEqual([{ currency: 'LKR', amount: stayGross(w.ctx, 1_000_000, 2) }]);
  });
});
