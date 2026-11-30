import { describe, expect, it } from 'vitest';
import {
  DomainError,
  type ReceiptPayload,
  addDiscount,
  addSeasonalRate,
  bookingCorrection,
  changeStay,
  checkIn,
  checkOut,
  commissionTotal,
  createBooking,
  getBooking,
  getFolio,
  issueCreditNote,
  issueReceipt,
  nightsToPutBack,
  putNightBack,
  setGuestTax,
  takePayment,
  updateProperty,
} from '../src';
import { type World, balance, expectBalanced, guest, revenue, world } from './helpers';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof DomainError ? e.code : String(e);
  }
  return null;
};
const payload = (r: { payload_json: string }) => JSON.parse(r.payload_json) as ReceiptPayload;

/**
 * The retester's stay: tax 18 % + service 10 %, a season of LKR 15,000 from 1 December (the room is
 * 9,000), Booking.com 30 Nov – 3 Dec (15 % commission), checked out with a discount and paid in full,
 * receipt A given; then a credit note for the night of 1 December.
 */
function creditedNight(w: World) {
  setGuestTax(w.ctx, { rateBps: 1800, inclusive: false, name: 'VAT' });
  updateProperty(w.ctx, { service_charge_bps: 1000 });
  addSeasonalRate(w.ctx, { roomId: w.rooms.lkr, name: 'High', startDate: '2026-12-01', endDate: '2027-01-10', rateMinor: 1_500_000, currency: 'LKR' });
  const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('booking_com'), checkIn: '2026-11-30', checkOut: '2026-12-03', commissionBps: 1500 });
  checkIn(w.ctx, id);
  addDiscount(w.ctx, { bookingId: id, amountMinor: 200_000, reason: 'Returning guest' });
  takePayment(w.ctx, { bookingId: id, tenders: [{ amountMinor: getFolio(w.ctx, id).balances[0].txn, currency: 'LKR', method: 'cash' }] });
  w.setDate('2026-12-03');
  checkOut(w.ctx, id);
  const receipt = issueReceipt(w.ctx, id);
  const nightOf = (date: string) => getFolio(w.ctx, id).lines.find((l) => l.kind === 'night' && !l.voided && l.service_date === date)!;
  const first = nightOf('2026-12-01');
  const note = issueCreditNote(w.ctx, receipt.id, { reason: 'Wrong price for 1 Dec', lineIds: [first.id] });
  return { id, receipt, note, first };
}

const commission = (w: World) => balance(w.ctx, 'exp_commission');

describe('after a credit note for one night, that night can be put back', () => {
  it('offers the credited night at its own (season) price; putting it back leaves the nights still on the receipt as they are', () => {
    const w = world('2026-11-30');
    const { id, receipt, first } = creditedNight(w);
    expect(bookingCorrection(w.ctx, id)).not.toBeNull();
    expect(nightsToPutBack(w.ctx, id)).toEqual([{ date: '2026-12-01', rateMinor: 1_500_000, currency: 'LKR' }]);
    const keptBefore = getFolio(w.ctx, id).lines.filter((l) => l.kind === 'night' && !l.voided).map((l) => l.id);

    putNightBack(w.ctx, id, '2026-12-01');
    const f = getFolio(w.ctx, id);
    const nights = f.lines.filter((l) => l.kind === 'night' && !l.voided);
    // The two nights on receipt A are the same lines (not reversed and reposted); the credited one is new.
    expect(nights.map((l) => l.id)).toEqual(expect.arrayContaining(keptBefore));
    expect(nights.map((l) => l.service_date).sort()).toEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
    expect(nights.find((l) => l.service_date === '2026-12-01')!.id).not.toBe(first.id);
    // Paid in full before the credit note: the bill is paid in full again.
    expect(f.balances).toEqual([]);
    expect(nightsToPutBack(w.ctx, id)).toEqual([]);
    expect(code(() => putNightBack(w.ctx, id, '2026-12-01'))).toBe('night_on_bill');
    // A new receipt shows the bill as it stands and ends the correction.
    const again = payload(issueReceipt(w.ctx, id));
    expect(again.lines.filter((l) => l.kind === 'night').map((l) => l.unitPriceMinor)).toEqual([900_000, 1_500_000, 1_500_000]);
    expect(bookingCorrection(w.ctx, id)).toBeNull();
    expect(payload(receipt).totals[0].total).toBe(again.totals[0].total);
    expect(commission(w)).toBe(commissionTotal(getBooking(w.ctx, id)));
    expectBalanced(w.ctx);
  });

  it('at another price typed for that night: only that night is new on the bill, the commission follows, the books balance', () => {
    const w = world('2026-11-30');
    const { id } = creditedNight(w);
    const revenueBefore = revenue(w.ctx);
    putNightBack(w.ctx, id, '2026-12-01', { rateMinor: 1_200_000 });
    const b = getBooking(w.ctx, id);
    expect(JSON.parse(b.night_rates!)).toEqual([900_000, 1_200_000, 1_500_000]);
    const f = getFolio(w.ctx, id);
    const back = f.lines.find((l) => l.kind === 'night' && !l.voided && l.service_date === '2026-12-01')!;
    // 12,000 + 10 % service + 18 % tax on the price.
    expect(back.gross_minor).toBe(1_200_000 + 120_000 + 216_000);
    expect(revenue(w.ctx) - revenueBefore).toBe(1_200_000);
    // The guest owes only what the night now costs less than before was credited: 15,000 night credited, 12,000 put back.
    expect(f.balances).toEqual([{ currency: 'LKR', txn: -(1_500_000 - 1_200_000) * 1.28, base: -(1_500_000 - 1_200_000) * 1.28 }]);
    // The commission follows the price: 15 % of 9,000 + 12,000 + 15,000.
    expect(commissionTotal(b)).toBe(0.15 * 3_600_000);
    expect(commission(w)).toBe(commissionTotal(b));
    const receipt = payload(issueReceipt(w.ctx, id));
    expect(receipt.lines.filter((l) => l.kind === 'night').map((l) => l.unitPriceMinor)).toEqual([900_000, 1_200_000, 1_500_000]);
    expectBalanced(w.ctx);
  });

  it('"Change dates or price" now works too: it puts the credited night back and leaves the given nights; changing a given night is still refused', () => {
    const w = world('2026-11-30');
    const { id } = creditedNight(w);
    // A typed price would change the nights on the receipt: refused, as before.
    expect(code(() => changeStay(w.ctx, id, { rateMinor: 1_000_000, reason: 'x' }))).toBe('use_credit_note');
    // Taking a night that is on the receipt off: refused.
    expect(code(() => changeStay(w.ctx, id, { checkOut: '2026-12-02', reason: 'x' }))).toBe('use_credit_note');
    // Same dates and prices: the credited night comes back at its own price, the other two are untouched.
    changeStay(w.ctx, id, { reason: 'Put back' });
    expect(getFolio(w.ctx, id).lines.filter((l) => l.kind === 'night' && !l.voided).length).toBe(3);
    expect(getFolio(w.ctx, id).balances).toEqual([]);
    // A night added after the stay (not on any receipt) can be added the same way.
    changeStay(w.ctx, id, { checkOut: '2026-12-04', reason: 'Stayed one more night' });
    expect(getFolio(w.ctx, id).lines.filter((l) => l.kind === 'night' && !l.voided).map((l) => l.service_date)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03']);
    expect(commission(w)).toBe(commissionTotal(getBooking(w.ctx, id)));
    expectBalanced(w.ctx);
  });
});
