import { describe, expect, it } from 'vitest';
import { DomainError, addGuest, addRoom, createBooking, createProperty, getFolio, getRate, receiveDeposit, refund, seedExtras, DICTS, stableId } from '../src';
import { nodeRandom, openNodeDb } from '../src/drivers/node';
import { expectBalanced } from './helpers';

/** A guesthouse in rupees only that never fetched a rate (offline since it was set up). */
function lkrOnly() {
  const ctx = createProperty(openNodeDb(), { random: nodeRandom, clock: () => new Date('2026-11-01T06:00:00Z') }, { name: 'Palm Rest' });
  const room = addRoom(ctx, { name: 'Room 1', baseRateMinor: 900_000, currency: 'LKR' });
  seedExtras(ctx, DICTS.en.extras as Record<string, string>);
  const id = createBooking(ctx, { guestId: addGuest(ctx, { name: 'Euro Guest' }), roomId: room, channelId: stableId(ctx.propertyId, 'channel', 'direct'), checkIn: '2026-11-10', checkOut: '2026-11-12' });
  return { ctx, id };
}

describe('a deposit in foreign money when no rate is known', () => {
  it('without a rate it is refused with the missing-rate message the form shows', () => {
    const { ctx, id } = lkrOnly();
    expect(() => receiveDeposit(ctx, { bookingId: id, amountMinor: 5_000, currency: 'EUR', method: 'cash' })).toThrow(DomainError);
    try {
      receiveDeposit(ctx, { bookingId: id, amountMinor: 5_000, currency: 'EUR', method: 'cash' });
    } catch (e) {
      expect((e as DomainError).code).toBe('missing_rate');
      expect((e as DomainError).vars).toEqual({ currency: 'EUR' });
    }
  });

  it('with the rate typed on the form it is taken, and the rate is kept for the day', () => {
    const { ctx, id } = lkrOnly();
    receiveDeposit(ctx, { bookingId: id, amountMinor: 5_000, currency: 'EUR', method: 'cash', rateE6: 330_000_000 });
    expect(getRate(ctx, 'EUR')).toBe(330_000_000);
    expect(getFolio(ctx, id).deposits).toEqual([{ currency: 'EUR', amount: 5_000, base: 1_650_000 }]);
    // Given back from the bill's money panel in the same money.
    refund(ctx, { bookingId: id, amountMinor: 5_000, currency: 'EUR', method: 'cash', from: 'deposit', reason: 'Cancelled', rateE6: 330_000_000 });
    expect(getFolio(ctx, id).deposits).toEqual([]);
    expectBalanced(ctx);
  });
});
