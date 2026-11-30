import { describe, expect, it } from 'vitest';
import {
  addExtra,
  checkIn,
  createBooking,
  fromBaseCovering,
  getFolio,
  getSale,
  issueReceipt,
  issueSaleReceipt,
  previewCheckout,
  previewSale,
  renderReceiptText,
  sellBasket,
  setRate,
  takePayment,
  toBase,
} from '../src';
import { balance, expectBalanced, guest, world } from './helpers';

const R305 = 305_000_000;

describe('a rounding difference is not a tip', () => {
  it('USD room 2 × 45.50 at 305 + breakfast LKR 1,500, "Rest in USD": 95.92, LKR 0.60 is rounding (FX), no tip', () => {
    const w = world('2026-11-01');
    setRate(w.ctx, 'USD', R305);
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.usd, channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-03', rateMinor: 4_550 });
    checkIn(w.ctx, id, { rateE6: R305 });
    addExtra(w.ctx, { bookingId: id, extraItemId: w.extra('breakfast') });
    const rates = { USD: R305 };
    const due = previewCheckout(w.ctx, id, { rates }).due;
    expect(due).toBe(2_925_500);
    // "Rest in USD" fills 95.92, worth LKR 29,255.60.
    const tenders = [{ amountMinor: 9_592, currency: 'USD', method: 'cash' as const }];
    const paid = takePayment(w.ctx, { bookingId: id, tenders, rates, overpaidAsTip: true });
    expect(paid).toMatchObject({ tip: 0, rounding: 60, balances: [] });
    expect(balance(w.ctx, 'rev_tips')).toBe(0);
    expect(balance(w.ctx, 'exp_fx')).toBe(-60);
    const receipt = issueReceipt(w.ctx, id);
    const text = renderReceiptText(JSON.parse(receipt.payload_json));
    expect(text).not.toMatch(/Tip/);
    expect(text).toMatch(/Paid in full/);
    expect(getFolio(w.ctx, id).settled).toBe(true);
    expectBalanced(w.ctx);
    // The button asks for the smallest dollar amount that covers the bill, and the screen shows no tip.
    expect(fromBaseCovering(due, 'USD', R305)).toBe(9_592);
    expect(fromBaseCovering(2_925_400, 'USD', R305)).toBe(9_592); // 95.915… rounds down to 95.91, which falls short
  });

  it('one US cent or more above the bill is still a tip', () => {
    const w = world('2026-11-01');
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-02', rateMinor: 900_000 });
    checkIn(w.ctx, id);
    // LKR 9,000 at 300 is exactly USD 30; USD 31 is LKR 300 above it.
    const paid = takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: 3_100, currency: 'USD', method: 'cash' }], overpaidAsTip: true });
    expect(paid).toMatchObject({ tip: 30_000, rounding: 0 });
    expectBalanced(w.ctx);
  });

  it('without overpaidAsTip the rounding is no credit for the guest either', () => {
    const w = world('2026-11-01');
    setRate(w.ctx, 'USD', R305);
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-02', rateMinor: 150_000 });
    checkIn(w.ctx, id);
    const paid = takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: fromBaseCovering(150_000, 'USD', R305), currency: 'USD', method: 'cash' }], rates: { USD: R305 } });
    expect(paid.balances).toEqual([]);
    expect(paid.rounding).toBe(60);
    expectBalanced(w.ctx);
  });

  it('walk-in sale: breakfast LKR 1,500 paid USD 4.92 at 305 is rounding, not a tip', () => {
    const w = world('2026-11-01');
    setRate(w.ctx, 'USD', R305);
    const lines = [{ extraItemId: w.extra('breakfast'), qty: 1 }];
    const tenders = [{ amountMinor: 492, currency: 'USD', method: 'cash' as const }];
    expect(toBase(492, 'USD', R305)).toBe(150_060);
    const sale = sellBasket(w.ctx, { lines, tenders, rates: { USD: R305 } });
    expect(sale).toMatchObject({ tip: 0, rounding: 60 });
    expect(getSale(w.ctx, sale.saleId)).toMatchObject({ totalBase: 150_000, tip: 0, rounding: 60, paidBase: 150_060 });
    const text = renderReceiptText(JSON.parse(issueSaleReceipt(w.ctx, sale.saleId).payload_json));
    expect(text).not.toMatch(/Tip/);
    expect(balance(w.ctx, 'rev_tips')).toBe(0);
    expect(balance(w.ctx, 'exp_fx')).toBe(-60);
    expectBalanced(w.ctx);
    expect(previewSale(w.ctx, { lines, tenders, rates: { USD: R305 } })).toMatchObject({ dueBase: 150_000, short: 0, tip: 0, rounding: 60 });
  });
});
