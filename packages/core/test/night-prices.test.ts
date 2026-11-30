import { describe, expect, it } from 'vitest';
import {
  addSeasonalRate,
  changeStay,
  checkIn,
  commissionTotal,
  createBooking,
  forecast,
  getBooking,
  getFolio,
  nightPrices,
  nightRatesOf,
  stayGrossOf,
  stayRates,
} from '../src';
import { balance, expectBalanced, guest, world } from './helpers';

/** Room 1 costs 9,000 a night; "High" 15 December to 10 January costs 15,000. */
function season(date = '2026-12-01') {
  const w = world(date);
  addSeasonalRate(w.ctx, { roomId: w.rooms.lkr, name: 'High', startDate: '2026-12-15', endDate: '2027-01-10', rateMinor: 1_500_000, currency: 'LKR' });
  return w;
}
const nightLines = (w: ReturnType<typeof world>, id: string) => getFolio(w.ctx, id).lines.filter((l) => l.kind === 'night' && !l.voided).map((l) => [l.service_date, l.unit_price_minor]);

describe('a season price counts for its own nights only', () => {
  it('13 to 17 December: two normal nights and two season nights, 48,000', () => {
    const w = season();
    expect(nightPrices(w.ctx, w.rooms.lkr, '2026-12-13', '2026-12-17')).toEqual({ currency: 'LKR', rates: [900_000, 900_000, 1_500_000, 1_500_000] });
    expect(stayGrossOf(w.ctx, nightPrices(w.ctx, w.rooms.lkr, '2026-12-13', '2026-12-17').rates)).toBe(4_800_000);
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('booking_com'), checkIn: '2026-12-13', checkOut: '2026-12-17', commissionBps: 1500 });
    const b = getBooking(w.ctx, id);
    expect(nightRatesOf(b)).toEqual([900_000, 900_000, 1_500_000, 1_500_000]);
    // An app without the column posts its one price for every night: the average, same total.
    expect(b.rate_minor).toBe(1_200_000);
    expect(commissionTotal(b)).toBe(720_000);
    w.setDate('2026-12-13');
    checkIn(w.ctx, id);
    expect(nightLines(w, id)).toEqual([['2026-12-13', 900_000], ['2026-12-14', 900_000], ['2026-12-15', 1_500_000], ['2026-12-16', 1_500_000]]);
    expect(balance(w.ctx, 'rev_rooms')).toBe(-4_800_000);
    expect(balance(w.ctx, 'exp_commission')).toBe(720_000);
    expectBalanced(w.ctx);
  });

  it('10 to 14 January: one season night and three normal nights, 42,000', () => {
    const w = season();
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2027-01-10', checkOut: '2027-01-14' });
    expect(stayRates(getBooking(w.ctx, id))).toEqual([1_500_000, 900_000, 900_000, 900_000]);
    w.setDate('2027-01-10');
    checkIn(w.ctx, id);
    expect(balance(w.ctx, 'rev_rooms')).toBe(-4_200_000);
    expectBalanced(w.ctx);
  });

  it('a typed price is one price for every night; changing it later makes it one price too', () => {
    const w = season();
    const typed = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-13', checkOut: '2026-12-17', rateMinor: 1_000_000 });
    expect(getBooking(w.ctx, typed)).toMatchObject({ rate_minor: 1_000_000, night_rates: null });
    expect(stayRates(getBooking(w.ctx, typed))).toEqual([1_000_000, 1_000_000, 1_000_000, 1_000_000]);
    const calendar = createBooking(w.ctx, { guestId: guest(w, 'Ben'), roomId: w.rooms.third, channelId: w.channel('direct'), checkIn: '2026-12-20', checkOut: '2026-12-22' });
    changeStay(w.ctx, calendar, { rateMinor: 1_100_000 });
    expect(getBooking(w.ctx, calendar)).toMatchObject({ rate_minor: 1_100_000, night_rates: null });
  });

  it('a longer or shorter stay keeps the prices of its nights and prices added nights by their own date', () => {
    const w = season();
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-11', checkOut: '2026-12-13' });
    expect(stayRates(getBooking(w.ctx, id))).toEqual([900_000, 900_000]);
    // Before check-in: two nights more run into the season.
    changeStay(w.ctx, id, { checkOut: '2026-12-15' });
    changeStay(w.ctx, id, { checkOut: '2026-12-17' });
    expect(stayRates(getBooking(w.ctx, id))).toEqual([900_000, 900_000, 900_000, 900_000, 1_500_000, 1_500_000]);
    w.setDate('2026-12-11');
    checkIn(w.ctx, id);
    // In the house: one night shorter, then two longer.
    changeStay(w.ctx, id, { checkOut: '2026-12-16', reason: 'Leaves earlier' });
    expect(balance(w.ctx, 'rev_rooms')).toBe(-5_100_000);
    changeStay(w.ctx, id, { checkOut: '2026-12-18', reason: 'Stays longer' });
    expect(nightLines(w, id).slice(-3)).toEqual([['2026-12-15', 1_500_000], ['2026-12-16', 1_500_000], ['2026-12-17', 1_500_000]]);
    expect(balance(w.ctx, 'rev_rooms')).toBe(-8_100_000);
    expectBalanced(w.ctx);
  });

  it('the forecast counts each month at its own nights', () => {
    const w = season();
    createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2027-01-10', checkOut: '2027-01-14' });
    // Without history only what is booked is shown: January is these four nights.
    const jan = forecast(w.ctx, 3).months.find((m) => m.month === '2027-01')!;
    expect(jan).toMatchObject({ bookedNights: 4, rooms: 4_200_000 });
  });

  it('a list that does not fit the stay is read as one price, never an error', () => {
    const w = season();
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-13', checkOut: '2026-12-17' });
    const b = getBooking(w.ctx, id);
    for (const bad of ['[9000', '{"a":1}', '[1,2,3]', '[900000,900000,1500000,-1]', '[900000,900000,1500000,1.5]', '"x"', 'null']) expect(nightRatesOf({ ...b, night_rates: bad }), bad).toBeNull();
    // An app without the column changed the price: rate_minor no longer the average of the list.
    expect(nightRatesOf({ ...b, rate_minor: 1_000_000 })).toBeNull();
    expect(stayRates({ ...b, rate_minor: 1_000_000 })).toEqual([1_000_000, 1_000_000, 1_000_000, 1_000_000]);
    // Or the dates: a list of four for a stay of five.
    expect(nightRatesOf({ ...b, check_out: '2026-12-18' })).toBeNull();
  });
});
