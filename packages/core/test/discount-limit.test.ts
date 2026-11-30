import { describe, expect, it } from 'vitest';
import { DomainError, addDiscount, addExtra, checkIn, createBooking, discountLimit, getFolio, previewCheckout, receiveDeposit, setGuestTax, takePayment } from '../src';
import { type World, balance, expectBalanced, guest, world } from './helpers';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof DomainError ? e.code : String(e);
  }
  return null;
};

/** The retester's stay: tax 18 % on top, one night LKR 8,000 (bill 9,440), checked in. */
function oneNight(w: World, opts: { channel?: string; paymentModel?: 'platform_collects' } = {}): string {
  setGuestTax(w.ctx, { rateBps: 1800, inclusive: false, name: 'VAT' });
  const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel(opts.channel ?? 'direct'), checkIn: '2026-11-30', checkOut: '2026-12-01', rateMinor: 800_000, paymentModel: opts.paymentModel });
  checkIn(w.ctx, id);
  return id;
}

describe('a discount is never more than the bill', () => {
  it('discount 20,000 (and 10,000) on a bill of 8,000 + tax: the preview says so and shows the credit it would make; the core refuses it', () => {
    const w = world('2026-11-30');
    const id = oneNight(w);
    expect(discountLimit(w.ctx, id)).toBe(800_000);
    for (const typed of [2_000_000, 1_000_000]) {
      const p = previewCheckout(w.ctx, id, { discountMinor: typed });
      expect(p.discountTooLarge).toBe(true);
      // Never hidden: the figure the core works out is below zero, and it is credit for the guest.
      expect(p.due).toBe(944_000 - Math.round(typed * 1.18));
      expect(p.due).toBeLessThan(0);
      expect(p.credit).toBe(-p.due);
      expect(code(() => addDiscount(w.ctx, { bookingId: id, amountMinor: typed, reason: 'x' }))).toBe('discount_too_large');
    }
    // Nothing was booked: no receipt total below zero, no negative tax.
    expect(getFolio(w.ctx, id).balances).toEqual([{ currency: 'LKR', txn: 944_000, base: 944_000 }]);
    expect(balance(w.ctx, 'taxes_payable')).toBe(-144_000);
    expectBalanced(w.ctx);
  });

  it('a 100 % discount stays possible: nothing to pay, no credit, tax back to zero; then nothing more can be taken off', () => {
    const w = world('2026-11-30');
    const id = oneNight(w);
    const p = previewCheckout(w.ctx, id, { discountMinor: 800_000 });
    expect(p).toMatchObject({ discountTooLarge: false, due: 0, credit: 0 });
    addDiscount(w.ctx, { bookingId: id, amountMinor: 800_000, reason: 'Friend' });
    expect(getFolio(w.ctx, id).balances).toEqual([]);
    expect(balance(w.ctx, 'taxes_payable')).toBe(0);
    expect(discountLimit(w.ctx, id)).toBe(0);
    expect(code(() => addDiscount(w.ctx, { bookingId: id, amountMinor: 1, reason: 'x' }))).toBe('discount_too_large');
    expectBalanced(w.ctx);
  });

  it('the bill is the charges the discount comes off, before tax and service charge, less earlier discounts; payments do not count', () => {
    const w = world('2026-11-30');
    const id = oneNight(w);
    addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast') });
    // Paid in full: the discount is still possible, it leaves credit for the guest (what was paid, given back).
    takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: getFolio(w.ctx, id).balances[0].txn, currency: 'LKR', method: 'cash' }] });
    expect(discountLimit(w.ctx, id)).toBe(800_000);
    addDiscount(w.ctx, { bookingId: id, amountMinor: 300_000, reason: 'Late check-in' });
    expect(discountLimit(w.ctx, id)).toBe(500_000);
    expect(code(() => addDiscount(w.ctx, { bookingId: id, amountMinor: 500_001, reason: 'x' }))).toBe('discount_too_large');
    addDiscount(w.ctx, { bookingId: id, amountMinor: 500_000, reason: 'Rest of the room' });
    // Only the breakfast's tax is left: never below zero.
    expect(-balance(w.ctx, 'taxes_payable')).toBeGreaterThanOrEqual(0);
    expect(getFolio(w.ctx, id).balances).toEqual([{ currency: 'LKR', txn: -944_000, base: -944_000 }]);
    expectBalanced(w.ctx);
  });

  it("nights the platform collects are not the guest's bill: nothing to take a room discount off", () => {
    const w = world('2026-11-30');
    const id = oneNight(w, { channel: 'booking_com', paymentModel: 'platform_collects' });
    expect(discountLimit(w.ctx, id)).toBe(0);
    expect(previewCheckout(w.ctx, id, { discountMinor: 100_000 }).discountTooLarge).toBe(true);
  });

  it('credit the guest already has (a deposit above the bill) is shown as credit, not as "settled"', () => {
    const w = world('2026-11-30');
    setGuestTax(w.ctx, { rateBps: 1800, inclusive: false, name: 'VAT' });
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-30', checkOut: '2026-12-01', rateMinor: 800_000 });
    receiveDeposit(w.ctx, { bookingId: id, amountMinor: 2_000_000, currency: 'LKR', method: 'cash' });
    checkIn(w.ctx, id);
    expect(previewCheckout(w.ctx, id)).toMatchObject({ due: -1_056_000, credit: 1_056_000, discountTooLarge: false });
  });
});

describe('a discount without a reason is called "Discount" once', () => {
  it('the word itself, in any language, is no reason; a typed reason is', async () => {
    const { discountReason } = await import('../src');
    expect(discountReason('Discount')).toBeNull();
    expect(discountReason('වට්ටම')).toBeNull();
    expect(discountReason('தள்ளுபடி')).toBeNull();
    expect(discountReason('  ')).toBeNull();
    expect(discountReason(null)).toBeNull();
    expect(discountReason('Returning guest')).toBe('Returning guest');
  });
});
