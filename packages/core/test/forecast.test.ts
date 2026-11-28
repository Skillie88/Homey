import { describe, expect, it } from 'vitest';

import { acct, addExtra, addExtraItem, addRecurringExpense, checkIn, createBooking, forecast, forecastBasis, opportunities, periodSummary, profitBy } from '../src';
import { expectBalanced, guest, world } from './helpers';

/**
 * September: Room 1 (LKR 9,000) direct for 15 nights with LKR 1,000 of extras a night,
 * Room 3 (LKR 12,000) through Booking.com (15 %) for 15 nights. 30 of 90 room nights sold.
 * Rent of LKR 60,000 a month. Then two bookings for November.
 */
function september() {
  const w = world('2026-09-01');
  const anna = guest(w, 'Anna Schmidt');
  const direct = createBooking(w.ctx, { guestId: anna, roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-09-01', checkOut: '2026-09-16' });
  checkIn(w.ctx, direct);
  addExtra(w.ctx, { bookingId: direct, extraItemId: w.extra('breakfast'), qty: 15, unitPriceMinor: 100_000 });
  const platform = createBooking(w.ctx, { guestId: guest(w, 'Ben Carter'), roomId: w.rooms.third, channelId: w.channel('booking_com'), checkIn: '2026-09-01', checkOut: '2026-09-16' });
  checkIn(w.ctx, platform);
  addRecurringExpense(w.ctx, { name: 'Rent', accountId: acct(w.ctx, 'exp_rent'), amountMinor: 6_000_000 });
  w.setDate('2026-10-01');
  return { w, anna };
}

describe('forecast', () => {
  it('shows only what is booked while there is too little history', () => {
    const w = world('2026-09-01');
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-09-01', checkOut: '2026-09-02' });
    checkIn(w.ctx, id);
    w.setDate('2026-09-05');
    createBooking(w.ctx, { guestId: guest(w, 'Later Guest'), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-10-10', checkOut: '2026-10-12' });

    const f = forecast(w.ctx);
    expect(f.basis).toBeNull();
    expect(f.months.map((m) => m.month)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12']);
    const october = f.months[1];
    expect(october.bookedNights).toBe(2);
    expect(october.expectedNights).toBe(2);
    expect(october.rooms).toBe(1_800_000);
    expect(october.profit).toBe(october.profitIfNoMoreBookings);
    expect(opportunities(w.ctx)).toEqual([]);
  });

  it('reads the track record from the books', () => {
    const { w } = september();
    expect(forecastBasis(w.ctx)).toEqual({
      from: '2026-09-01',
      to: '2026-09-30',
      days: 30,
      nights: 30,
      occupancyBps: 3333,
      ratePerNight: 1_050_000, // (135,000 + 180,000) / 30
      commissionBps: 857, // 27,000 of 315,000
      extrasPerNight: 50_000, // 15,000 / 30
      variablePerNight: 0,
    });
    expectBalanced(w.ctx);
  });

  it('adds usual nights to booked nights, and uses a returning guest\'s own spending on extras', () => {
    const { w, anna } = september();
    // Anna comes back for 10 nights; a new guest books the dollar room for 3 nights through Airbnb (15.5 %).
    createBooking(w.ctx, { guestId: anna, roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-01', checkOut: '2026-11-11' });
    createBooking(w.ctx, { guestId: guest(w, 'New Guest'), roomId: w.rooms.usd, channelId: w.channel('airbnb'), checkIn: '2026-11-05', checkOut: '2026-11-08' });

    const f = forecast(w.ctx);
    const november = f.months.find((m) => m.month === '2026-11')!;
    expect(november).toEqual({
      month: '2026-11',
      running: false,
      seasonal: false,
      availableNights: 90,
      bookedNights: 13,
      expectedNights: 30, // a third of 90, as in September
      // booked: 10 × 9,000 + USD 90 at 300 = 117,000; 17 more nights at the usual 10,500
      rooms: 11_700_000 + 17 * 1_050_000,
      // Anna spent 1,000 a night before; others the usual 500
      extras: 10 * 100_000 + 3 * 50_000 + 17 * 50_000,
      // Airbnb 15.5 % of USD 90 = LKR 4,185; usual 8.57 % on the other nights
      variableCosts: 418_500 + 1_529_745,
      fixedCosts: 6_000_000,
      profit: 29_550_000 + 2_000_000 - 1_948_245 - 6_000_000,
      profitIfNoMoreBookings: 11_700_000 + 1_150_000 - 418_500 - 6_000_000,
    });

    // The month we are in: nothing booked for the rest of October, so everything is "usual".
    const october = f.months[0];
    expect(october.running).toBe(true);
    expect(october.bookedNights).toBe(0);
    expect(october.expectedNights).toBe(30);
    expect(october.profit).toBe(31_500_000 + 1_500_000 - 2_699_550 - 6_000_000);
    expect(october.profitIfNoMoreBookings).toBe(-6_000_000);
    expectBalanced(w.ctx);
  });

  it('uses the same month last year once the books go back that far', () => {
    const w = world('2025-11-01');
    for (const [roomId, name] of [
      [w.rooms.lkr, 'A'],
      [w.rooms.usd, 'B'],
      [w.rooms.third, 'C'],
    ] as const) {
      checkIn(w.ctx, createBooking(w.ctx, { guestId: guest(w, name), roomId, channelId: w.channel('direct'), checkIn: '2025-11-01', checkOut: '2025-12-01' }));
    }
    w.setDate('2026-10-20');
    const f = forecast(w.ctx, 1);
    expect(f.basis!.from).toBe('2025-11-01');
    expect(f.basis!.occupancyBps).toBeLessThan(1000);
    const november = f.months[1];
    expect(november.seasonal).toBe(true);
    expect(november.expectedNights).toBe(90); // full, as in November last year
    expect(f.months[0].seasonal).toBe(false);
    expectBalanced(w.ctx);
  });
});

describe('opportunities', () => {
  it('points at platform commission and at extras worth selling more or looking at again', () => {
    const { w } = september();
    const dinner = addExtraItem(w.ctx, { name: 'Dinner', priceMinor: 200_000, estCostMinor: 180_000 });
    const tour = addExtraItem(w.ctx, { name: 'Village tour', priceMinor: 500_000, estCostMinor: 100_000 });
    w.setDate('2026-09-10');
    const walkIn = createBooking(w.ctx, { guestId: guest(w, 'Walk In'), roomId: w.rooms.usd, channelId: w.channel('walk_in'), checkIn: '2026-09-10', checkOut: '2026-09-11' });
    checkIn(w.ctx, walkIn);
    addExtra(w.ctx, { bookingId: walkIn, extraItemId: dinner, qty: 4 });
    addExtra(w.ctx, { bookingId: walkIn, extraItemId: tour, qty: 2 });
    w.setDate('2026-10-01');

    const found = opportunities(w.ctx);
    const kinds = found.map((o) => o.kind);
    expect(kinds).toContain('book_direct');
    expect(found.find((o) => o.kind === 'book_direct')).toMatchObject({ commissionPerMonth: 2_700_000, gainPerMonth: 270_000, platformShareBps: 4839 }); // 15 of 31 nights

    // Dinner keeps 10 % after its cost: look at the price.
    expect(found.find((o) => o.kind === 'thin_extra')).toMatchObject({ name: 'Dinner', marginBps: 1000 });
    // The tour earns 4,000 each and is sold twice in 31 nights: one more per ten nights = 3.1 × 4,000 a month.
    expect(found.find((o) => o.kind === 'sell_more_extra' && o.name === 'Village tour')).toMatchObject({ per10Nights: 1, marginEach: 400_000, gainPerMonth: 1_240_000 });
    // Nothing is booked for the next two weeks: 42 free nights against a usual third full.
    expect(found.find((o) => o.kind === 'free_soon')).toMatchObject({ freeNights: 42, days: 14, occupancyBps: 0 });
    expect(kinds).not.toContain('quiet_day'); // needs eight weeks
    expectBalanced(w.ctx);
  });

  it('finds the day of the week that stays empty', () => {
    const w = world('2026-09-02');
    const regular = guest(w, 'Regular');
    // Eight weeks, Wednesday to Tuesday morning: the Tuesday night is never sold.
    for (let week = 0; week < 8; week++) {
      const day = new Date(Date.UTC(2026, 8, 2 + week * 7));
      const from = day.toISOString().slice(0, 10);
      const to = new Date(day.getTime() + 6 * 86_400_000).toISOString().slice(0, 10);
      w.setDate(from);
      checkIn(w.ctx, createBooking(w.ctx, { guestId: regular, roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: from, checkOut: to }));
    }
    w.setDate('2026-10-28');
    const quiet = opportunities(w.ctx).find((o) => o.kind === 'quiet_day');
    expect(quiet).toMatchObject({ weekday: 2, occupancyBps: 0, averageBps: 2857, gainPerMonth: 3_870_000 });
    expectBalanced(w.ctx);
  });
});

describe('profit per guest, room, extra and month', () => {
  it('splits one period four ways', () => {
    const { w } = september();
    const range = ['2026-09-01', '2026-09-30'] as const;

    // Anna: rooms 135,000 + extras 15,000, minus 15 breakfasts at an estimated 600 each. Ben: 180,000 minus 15 % commission.
    const guests = profitBy(w.ctx, ...range, 'guest');
    expect(guests.rows.map((r) => [r.label, r.count, r.revenue, r.costs, r.profit])).toEqual([
      ['Ben Carter', 15, 18_000_000, 2_700_000, 15_300_000],
      ['Anna Schmidt', 15, 15_000_000, 900_000, 14_100_000],
    ]);
    expect(guests.total).toEqual({ revenue: 33_000_000, costs: 3_600_000, profit: 29_400_000 });

    expect(profitBy(w.ctx, ...range, 'room').rows.map((r) => [r.label, r.profit])).toEqual([
      ['Room 3', 15_300_000],
      ['Room 1', 14_100_000],
    ]);

    const extras = profitBy(w.ctx, ...range, 'extra');
    expect(extras.rows).toHaveLength(1);
    expect(extras.rows[0]).toMatchObject({ key: 'breakfast', count: 15, revenue: 1_500_000, costs: 900_000, profit: 600_000 });

    // By month the books speak: everything earned minus every cost that was booked (estimates are not booked).
    const months = profitBy(w.ctx, '2026-08-15', '2026-12-31', 'month');
    expect(months.to).toBe('2026-10-01'); // never beyond today
    expect(months.rows.map((r) => [r.label, r.count, r.revenue, r.costs, r.profit])).toEqual([['2026-09', 30, 33_000_000, 2_700_000, 30_300_000]]);

    // Half the month: half the nights.
    expect(profitBy(w.ctx, '2026-09-01', '2026-09-05', 'guest').rows.map((r) => r.count)).toEqual([5, 5]);

    expect(periodSummary(w.ctx, ...range)).toMatchObject({ earned: 33_000_000, profit: 30_300_000, nights: 30, occupancyBps: 3333 });
    expectBalanced(w.ctx);
  });
});
