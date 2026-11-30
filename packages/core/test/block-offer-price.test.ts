import { describe, expect, it } from 'vitest';
import { addSeasonalRate, blockOffer, bookingFromBlock, getBooking, listIcalBlocks, parseIcal, saveIcalBlocks, setGuestTax, stayGrossOf, stayRates } from '../src';
import { world } from './helpers';

const ics = (stays: Array<[string, string, string]>) =>
  `BEGIN:VCALENDAR\n${stays.map(([uid, from, to]) => `BEGIN:VEVENT\nUID:${uid}\nDTSTART;VALUE=DATE:${from}\nDTEND;VALUE=DATE:${to}\nSUMMARY:Reserved\nEND:VEVENT\n`).join('')}END:VCALENDAR`;

describe('"Add all" / "Add as booking" states what is booked', () => {
  it('tax 18 %, a season of 15,000 from 4 Dec, three Airbnb stays: 21,240 + 46,020 + 35,400 = 102,660, as booked', () => {
    const w = world('2026-11-30');
    setGuestTax(w.ctx, { rateBps: 1800, inclusive: false, name: 'VAT' });
    addSeasonalRate(w.ctx, { roomId: w.rooms.lkr, name: 'High', startDate: '2026-12-04', endDate: '2027-01-10', rateMinor: 1_500_000, currency: 'LKR' });
    saveIcalBlocks(w.ctx, w.channel('airbnb'), w.rooms.lkr, parseIcal(ics([['a', '20261130', '20261202'], ['b', '20261203', '20261206'], ['c', '20261208', '20261210']])));
    const blocks = listIcalBlocks(w.ctx, { unknownOnly: true });
    const offers = blocks.map((b) => blockOffer(w.ctx, b.id));
    expect(offers.map((o) => o.totalMinor)).toEqual([2_124_000, 4_602_000, 3_540_000]);
    expect(offers.reduce((s, o) => s + o.nights, 0)).toBe(7);
    expect(offers.reduce((s, o) => s + o.totalMinor, 0)).toBe(10_266_000);
    // What is booked is what the question said.
    for (const [i, b] of blocks.entries()) {
      const booking = getBooking(w.ctx, bookingFromBlock(w.ctx, b.id));
      expect(stayGrossOf(w.ctx, stayRates(booking))).toBe(offers[i].totalMinor);
      expect(booking.currency).toBe(offers[i].currency);
    }
  });
});
