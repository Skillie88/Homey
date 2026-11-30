import { describe, expect, it } from 'vitest';
import { checkIn, checkInIsOffDay, createBooking, getBooking } from '../src';
import { guest, world } from './helpers';

describe('check-in on another day than the stay asks first', () => {
  it('a stay 17 months ahead, a stay that started three days ago: ask; today or last night: no question', () => {
    const w = world('2026-11-30');
    const at = (checkInDate: string) => ({ check_in: checkInDate });
    expect(checkInIsOffDay(w.ctx, at('2028-05-01'))).toBe(true);
    expect(checkInIsOffDay(w.ctx, at('2026-12-01'))).toBe(true);
    expect(checkInIsOffDay(w.ctx, at('2026-11-27'))).toBe(true);
    expect(checkInIsOffDay(w.ctx, at('2026-11-30'))).toBe(false);
    expect(checkInIsOffDay(w.ctx, at('2026-11-29'))).toBe(false);
  });

  it('after "Check in anyway" the check-in itself still works as before', () => {
    const w = world('2026-11-30');
    const id = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2028-05-01', checkOut: '2028-05-03' });
    expect(checkInIsOffDay(w.ctx, getBooking(w.ctx, id))).toBe(true);
    checkIn(w.ctx, id);
    expect(getBooking(w.ctx, id).status).toBe('checked_in');
  });
});
