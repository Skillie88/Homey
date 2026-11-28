import { describe, expect, it } from 'vitest';

import { dashboard, forecast, getProperty, listBookings, listRooms, opportunities, relabelDemo, seedDemo, todayOverview, updateRoom } from '../src';
import { nodeRandom, openNodeDb } from '../src/drivers/node';
import { expectBalanced } from './helpers';

describe('example guesthouse for the demo', () => {
  it('is built with the ordinary bookkeeping and comes out balanced', () => {
    const db = openNodeDb();
    const clock = () => new Date('2026-11-28T06:00:00Z');
    const ctx = seedDemo(db, { random: nodeRandom, clock });
    expect(ctx.today()).toBe('2026-11-28');
    expectBalanced(ctx);

    // Enough behind it for the dashboard, the forecast and the tips to have something to show.
    const bookings = listBookings(ctx);
    expect(bookings.length).toBeGreaterThan(40);
    expect(bookings.filter((b) => b.status === 'confirmed' && b.check_in > '2026-11-28').length).toBeGreaterThanOrEqual(10);
    const november = dashboard(ctx, '2026-11');
    expect(november.earned).toBeGreaterThan(0);
    expect(november.extras.length).toBeGreaterThanOrEqual(3);
    const f = forecast(ctx);
    expect(f.basis).not.toBeNull();
    expect(f.basis!.days).toBe(75);
    expect(f.months).toHaveLength(4);
    expect(opportunities(ctx).length).toBeGreaterThanOrEqual(2);
    const today = todayOverview(ctx);
    expect(today.arrivals.length + today.inHouse.length + today.departures.length).toBeGreaterThan(0);

    // The browser keeps the database in localStorage: it has to stay well under the limit.
    const bytes = db.scalar<number>('PRAGMA page_count', [], 0) * db.scalar<number>('PRAGMA page_size', [], 0);
    expect(bytes).toBeLessThan(2_500_000);
  });

  it('follows the language of the website, without touching what the visitor renamed', () => {
    const ctx = seedDemo(openNodeDb(), { random: nodeRandom, clock: () => new Date('2026-11-28T06:00:00Z') });
    const [first, second] = listRooms(ctx);
    expect(first.name).toBe('Garden room');
    updateRoom(ctx, second.id, { name: 'Blue room' });
    relabelDemo(ctx, 'si');
    expect(getProperty(ctx).default_language).toBe('si');
    expect(listRooms(ctx).map((r) => r.name).slice(0, 2)).toEqual(['උද්‍යාන කාමරය', 'Blue room']);
    relabelDemo(ctx, 'ta');
    expect(listRooms(ctx)[0].name).toBe('தோட்ட அறை');
    expectBalanced(ctx);
  });

  it('looks the same every time', () => {
    const clock = () => new Date('2026-11-28T06:00:00Z');
    const a = seedDemo(openNodeDb(), { random: nodeRandom, clock });
    const b = seedDemo(openNodeDb(), { random: nodeRandom, clock });
    expect(dashboard(a, '2026-10').earned).toBe(dashboard(b, '2026-10').earned);
    expect(dashboard(a, '2026-10').roomNights).toBe(dashboard(b, '2026-10').roomNights);
  });
});
