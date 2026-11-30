import { describe, expect, it } from 'vitest';
import { DomainError, cancelBooking, createBooking, getBooking, getFolio, receiveDeposit, refund } from '../src';
import { type World, balance, expectBalanced, guest, world } from './helpers';

function booked(w: World, deposit: number, currency = 'LKR'): string {
  const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-10', checkOut: '2026-11-12' });
  if (deposit > 0) receiveDeposit(w.ctx, { bookingId: id, amountMinor: deposit, currency, method: 'cash' });
  return id;
}

const code = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    return e instanceof DomainError ? { code: e.code, vars: e.vars } : String(e);
  }
  return null;
};

describe('no-show fee and the deposit', () => {
  it('fee 5,000 with a deposit of 5,000: the deposit pays the fee, nothing owed, nothing to give back', () => {
    const w = world('2026-11-11');
    const id = booked(w, 500_000);
    cancelBooking(w.ctx, id, { reason: 'Guest did not arrive', noShow: true, feeMinor: 500_000 });
    const f = getFolio(w.ctx, id);
    expect(f.booking.status).toBe('no_show');
    expect(f.deposits).toEqual([]);
    expect(f.balances).toEqual([]);
    expect(balance(w.ctx, 'rev_fees')).toBe(-500_000);
    expectBalanced(w.ctx);
  });

  it("the tester's steps (fee 5,000, then keep 5,000) are refused with a true message and nothing is saved", () => {
    const w = world('2026-11-11');
    const id = booked(w, 500_000);
    expect(code(() => cancelBooking(w.ctx, id, { reason: 'Guest did not arrive', noShow: true, feeMinor: 500_000, keepDeposit: [{ currency: 'LKR', amountMinor: 500_000 }] }))).toEqual({
      code: 'deposit_used_by_fee',
      vars: { amount: 'LKR 0' },
    });
    expect(getBooking(w.ctx, id).status).toBe('confirmed');
    expect(balance(w.ctx, 'rev_fees')).toBe(0);
    expectBalanced(w.ctx);
  });

  it('fee 3,000 with a deposit of 5,000: 2,000 stays to give back; keeping it as well is allowed', () => {
    const w = world('2026-11-11');
    const id = booked(w, 500_000);
    cancelBooking(w.ctx, id, { reason: 'Guest did not arrive', noShow: true, feeMinor: 300_000 });
    expect(getFolio(w.ctx, id).deposits).toEqual([{ currency: 'LKR', amount: 200_000, base: 200_000 }]);
    refund(w.ctx, { bookingId: id, amountMinor: 200_000, currency: 'LKR', method: 'cash', from: 'deposit', reason: 'Rest of the deposit' });
    expect(getFolio(w.ctx, id).settled).toBe(true);
    expectBalanced(w.ctx);

    const w2 = world('2026-11-11');
    const id2 = booked(w2, 500_000);
    cancelBooking(w2.ctx, id2, { reason: 'x', noShow: true, feeMinor: 300_000, keepDeposit: [{ currency: 'LKR', amountMinor: 200_000 }] });
    expect(balance(w2.ctx, 'rev_fees')).toBe(-500_000);
    expect(getFolio(w2.ctx, id2).settled).toBe(true);
    expectBalanced(w2.ctx);
  });

  it('fee 8,000 with a deposit of 5,000: the guest owes 3,000', () => {
    const w = world('2026-11-11');
    const id = booked(w, 500_000);
    cancelBooking(w.ctx, id, { reason: 'x', noShow: true, feeMinor: 800_000 });
    expect(getFolio(w.ctx, id).balances).toEqual([{ currency: 'LKR', txn: 300_000, base: 300_000 }]);
    expectBalanced(w.ctx);
  });

  it('fee 0 + keep 5,000 and a cancellation keeping 1,000 of 4,000 still work; keeping more than held says so', () => {
    const w = world('2026-11-11');
    const id = booked(w, 500_000);
    cancelBooking(w.ctx, id, { reason: 'x', noShow: true, feeMinor: 0, keepDeposit: [{ currency: 'LKR', amountMinor: 500_000 }] });
    expect(balance(w.ctx, 'rev_fees')).toBe(-500_000);
    const id2 = booked(w, 400_000);
    expect(code(() => cancelBooking(w.ctx, id2, { reason: 'x', keepDeposit: [{ currency: 'LKR', amountMinor: 500_000 }] }))).toEqual({ code: 'deposit_too_small', vars: {} });
    cancelBooking(w.ctx, id2, { reason: 'x', keepDeposit: [{ currency: 'LKR', amountMinor: 100_000 }] });
    expect(getFolio(w.ctx, id2).deposits).toEqual([{ currency: 'LKR', amount: 300_000, base: 300_000 }]);
    expectBalanced(w.ctx);
  });

  it('a deposit in dollars pays a fee in rupees at the rate', () => {
    const w = world('2026-11-11');
    const id = booked(w, 2_000, 'USD');
    cancelBooking(w.ctx, id, { reason: 'x', noShow: true, feeMinor: 300_000 });
    expect(getFolio(w.ctx, id).deposits).toEqual([{ currency: 'USD', amount: 1_000, base: 300_000 }]);
    expectBalanced(w.ctx);
  });
});
