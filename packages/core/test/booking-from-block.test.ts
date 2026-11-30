import { describe, expect, it } from 'vitest';
import { bookingFromBlock, checkIn, createBooking, getBooking, listBookings, listIcalBlocks, parseIcal, saveIcalBlocks } from '../src';
import { expectBalanced, guest, world } from './helpers';

// Two taken periods as Booking.com's calendar gives them: dates only, no name, no price, and the same
// words for a reservation and a closed night, so each one is the owner's own choice (`deliberate`).
const FEED = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:first@booking.com
DTSTART;VALUE=DATE:20261201
DTEND;VALUE=DATE:20261204
SUMMARY:CLOSED - Not available
END:VEVENT
BEGIN:VEVENT
UID:second@booking.com
DTSTART;VALUE=DATE:20261210
DTEND;VALUE=DATE:20261212
SUMMARY:CLOSED - Not available
END:VEVENT
END:VCALENDAR`;

describe('a booking from a platform calendar night', () => {
  it('makes the booking with that room, those dates, that platform and the room rate, once', () => {
    const w = world('2026-11-27');
    const bcom = w.channel('booking_com');
    saveIcalBlocks(w.ctx, bcom, w.rooms.lkr, parseIcal(FEED));
    const [first, second] = listIcalBlocks(w.ctx, { unknownOnly: true });

    expect(() => bookingFromBlock(w.ctx, first.id)).toThrow(/one by one/);
    const id = bookingFromBlock(w.ctx, first.id, { guestName: 'Booking.com guest', deliberate: true });
    const b = getBooking(w.ctx, id);
    expect([b.room_id, b.check_in, b.check_out, b.channel_id, b.rate_minor, b.currency]).toEqual([w.rooms.lkr, '2026-12-01', '2026-12-04', bcom, 900_000, 'LKR']);
    expect([b.guest_name, b.commission_bps, b.payment_model, b.status]).toEqual(['Booking.com guest', 1500, 'pay_at_property', 'confirmed']);
    expect(listIcalBlocks(w.ctx, { unknownOnly: true }).map((x) => x.id)).toEqual([second.id]);

    // A second tap (or a second phone) finds the same booking instead of making another.
    expect(bookingFromBlock(w.ctx, first.id)).toBe(id);
    expect(listBookings(w.ctx)).toHaveLength(1);
    // The next hourly read keeps it explained.
    saveIcalBlocks(w.ctx, bcom, w.rooms.lkr, parseIcal(FEED));
    expect(listIcalBlocks(w.ctx, { unknownOnly: true }).map((x) => x.id)).toEqual([second.id]);

    // Without a name given, the guest is named after the platform.
    expect(getBooking(w.ctx, bookingFromBlock(w.ctx, second.id, { deliberate: true })).guest_name).toBe('Booking.com guest');
    expect(listIcalBlocks(w.ctx, { unknownOnly: true })).toEqual([]);
    expect(listBookings(w.ctx)).toHaveLength(2);

    w.setDate('2026-12-01');
    checkIn(w.ctx, id, {});
    expectBalanced(w.ctx);
  });

  it('never books nights that another booking already has', () => {
    const w = world('2026-11-27');
    const bcom = w.channel('booking_com');
    createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-11', checkOut: '2026-12-13' });
    saveIcalBlocks(w.ctx, bcom, w.rooms.lkr, parseIcal(FEED));
    const overlapping = listIcalBlocks(w.ctx, { unknownOnly: true }).find((x) => x.start_date === '2026-12-10')!;
    expect(() => bookingFromBlock(w.ctx, overlapping.id, { deliberate: true })).toThrow(/overlap|nights/);
    expect(listBookings(w.ctx)).toHaveLength(1);
    expectBalanced(w.ctx);
  });

  it('a booking typed in by hand with the same dates explains the night at once', () => {
    const w = world('2026-11-27');
    const bcom = w.channel('booking_com');
    saveIcalBlocks(w.ctx, bcom, w.rooms.lkr, parseIcal(FEED));
    createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: bcom, checkIn: '2026-12-01', checkOut: '2026-12-04' });
    expect(listIcalBlocks(w.ctx, { unknownOnly: true }).map((x) => x.start_date)).toEqual(['2026-12-10']);
  });
});
