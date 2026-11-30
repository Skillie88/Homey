import { describe, expect, it } from 'vitest';
import { DomainError, MAX_AMOUNT_MINOR, checkIn, createBooking, getFolio, mulDiv, toBase, updateBooking } from '../src';
import { expectBalanced, guest, world } from './helpers';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof DomainError ? e.code : String(e);
  }
  return null;
};

describe('huge numbers are refused, never posted', () => {
  it("the retester's price of 10,000,000,000,000 a night is refused; the ceiling itself for a year adds up exactly", () => {
    const w = world('2026-11-30');
    expect(code(() => createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-30', checkOut: '2026-12-10', rateMinor: 1_000_000_000_000_000 }))).toBe('number_too_large');
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-30', checkOut: '2027-11-30', rateMinor: MAX_AMOUNT_MINOR });
    checkIn(w.ctx, id);
    const total = getFolio(w.ctx, id).charges[0].amount;
    expect(total).toBe(MAX_AMOUNT_MINOR * 365);
    expect(Number.isSafeInteger(total)).toBe(true);
    expectBalanced(w.ctx);
  });

  it('a stay longer than a year and more than 99 people are refused', () => {
    const w = world('2026-11-30');
    expect(code(() => createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-30', checkOut: '2027-12-01', rateMinor: 900_000 }))).toBe('stay_too_long');
    expect(code(() => createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-30', checkOut: '2026-12-01', rateMinor: 900_000, adults: 10_000_000_000_000 }))).toBe('number_too_large');
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-11-30', checkOut: '2026-12-01', rateMinor: 900_000, adults: 99 });
    expect(code(() => updateBooking(w.ctx, id, { adults: 100 }))).toBe('number_too_large');
  });

  it('money arithmetic beyond what is exact is refused instead of rounded', () => {
    expect(code(() => mulDiv(Number.MAX_SAFE_INTEGER, 10, 1))).toBe('number_too_large');
    expect(code(() => toBase(MAX_AMOUNT_MINOR * 1000, 'USD', 300_000_000_000))).toBe('number_too_large');
    expect(mulDiv(MAX_AMOUNT_MINOR, 365, 1)).toBe(MAX_AMOUNT_MINOR * 365);
  });
});
