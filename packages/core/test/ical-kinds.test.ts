import { describe, expect, it } from 'vitest';
import { blockKind, blockOffer, bookingFromBlock, calendarFeed, listBookings, listIcalBlocks, matchBlocks, parseIcal, saveIcalBlocks } from '../src';
import { world } from './helpers';

// Shaped like what the platforms send (November 2026), with invented ids.
const AIRBNB = `BEGIN:VCALENDAR
PRODID;X-RICAL-TZSOURCE=TZINFO:-//Airbnb Inc//Hosting Calendar 0.8.8//EN
CALSCALE:GREGORIAN
VERSION:2.0
BEGIN:VEVENT
DTEND;VALUE=DATE:20261207
DTSTART;VALUE=DATE:20261206
UID:1418fb94e984-b2a1cd2fb1b43d8f4b19b1a5c0a6ee1b@airbnb.com
DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/d
 etails/HMABCDEFGH\\nPhone Number (Last 4 Digits): 4321
SUMMARY:Reserved
END:VEVENT
BEGIN:VEVENT
DTEND;VALUE=DATE:20261222
DTSTART;VALUE=DATE:20261220
UID:1418fb94e984-aaaabbbbccccdddd@airbnb.com
SUMMARY:Reserved
END:VEVENT
BEGIN:VEVENT
DTEND;VALUE=DATE:20271230
DTSTART;VALUE=DATE:20270228
UID:7f3e2d1c0b9a-airbnb-not-available@airbnb.com
SUMMARY:Airbnb (Not available)
END:VEVENT
END:VCALENDAR`;

const BOOKING = `BEGIN:VCALENDAR
PRODID:-//admin.booking.com//NONSGML Booking.com Calendar//EN
BEGIN:VEVENT
DTSTART;VALUE=DATE:20261205
DTEND;VALUE=DATE:20261208
UID:3c1e0b8f2b6a7e8c@booking.com
SUMMARY:CLOSED - Not available
END:VEVENT
END:VCALENDAR`;

describe('a reservation, a closed night, or the platform does not say', () => {
  it('reads what each platform writes', () => {
    expect(blockKind('Reserved', 'airbnb')).toBe('stay');
    expect(blockKind('Airbnb (Not available)', 'airbnb')).toBe('closed');
    expect(blockKind('Not available', 'airbnb')).toBe('closed');
    expect(blockKind('John Smith (HMABCDEFGH)', 'airbnb')).toBe('stay');
    // Booking.com: every taken night says this, reservations included.
    expect(blockKind('CLOSED - Not available', 'booking_com')).toBe('unclear');
    expect(blockKind('Booking.com', 'booking_com')).toBe('unclear');
    expect(blockKind('Booked', 'agoda')).toBe('stay');
    expect(blockKind('Blocked', 'agoda')).toBe('closed');
    expect(blockKind(null, 'agoda')).toBe('unclear');
    expect(blockKind('Maintenance', 'other')).toBe('unclear');
    expect(blockKind('Reserved - not available', 'other')).toBe('unclear');
  });

  it('"Add all" books only reservations; closed, unclear and very long periods need the owner’s own yes', () => {
    const w = world('2026-11-30');
    const airbnb = w.channel('airbnb');
    const bcom = w.channel('booking_com');
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, parseIcal(AIRBNB));
    saveIcalBlocks(w.ctx, bcom, w.rooms.usd, parseIcal(BOOKING));
    const blocks = listIcalBlocks(w.ctx, { unknownOnly: true });
    expect(blocks.map((b) => [b.channel_key, b.start_date, b.kind])).toEqual([
      ['booking_com', '2026-12-05', 'unclear'],
      ['airbnb', '2026-12-06', 'stay'],
      ['airbnb', '2026-12-20', 'stay'],
      ['airbnb', '2027-02-28', 'closed'],
    ]);
    const [unclear, , , closed] = blocks;
    expect(blockOffer(w.ctx, closed.id)).toMatchObject({ nights: 305, rateMinor: 900_000, currency: 'LKR', totalMinor: 274_500_000, kind: 'closed', plain: false });

    // What the screen's "Add all" does: every block, without asking.
    for (const b of blocks) {
      try {
        bookingFromBlock(w.ctx, b.id);
      } catch {
        /* refused */
      }
    }
    expect(listBookings(w.ctx).map((b) => [b.check_in, b.check_out])).toEqual([
      ['2026-12-06', '2026-12-07'],
      ['2026-12-20', '2026-12-22'],
    ]);
    expect(() => bookingFromBlock(w.ctx, closed.id)).toThrow(/one by one/);
    expect(() => bookingFromBlock(w.ctx, unclear.id)).toThrow(/one by one/);

    // Still taken: on the calendar, against other bookings, and in the feed the other platforms read.
    expect(listIcalBlocks(w.ctx, { unknownOnly: true }).map((b) => b.kind)).toEqual(['unclear', 'closed']);
    const m = matchBlocks(parseIcal(AIRBNB), [{ id: 'x', room_id: 'r', check_in: '2027-03-01', check_out: '2027-03-03', status: 'confirmed' }], 'r');
    expect(m.conflicts.map((c) => c.block.summary)).toEqual(['Airbnb (Not available)']);
    expect(calendarFeed([{ id: closed.id, start: closed.start_date, end: closed.end_date }], { name: 'Room 1', now: '2026-11-30T00:00:00Z' })).toContain('DTSTART;VALUE=DATE:20270228');

    // The owner's own choice, after seeing the nights and the amount.
    bookingFromBlock(w.ctx, unclear.id, { deliberate: true });
    expect(listBookings(w.ctx)).toHaveLength(3);
  });

  it('a reservation longer than four weeks is not added without asking', () => {
    const w = world('2026-11-30');
    const airbnb = w.channel('airbnb');
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, parseIcal('BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:long\nDTSTART;VALUE=DATE:20261201\nDTEND;VALUE=DATE:20270115\nSUMMARY:Reserved\nEND:VEVENT\nEND:VCALENDAR'));
    const [long] = listIcalBlocks(w.ctx, { unknownOnly: true });
    expect(blockOffer(w.ctx, long.id)).toMatchObject({ nights: 45, kind: 'stay', plain: false });
    expect(() => bookingFromBlock(w.ctx, long.id)).toThrow(/one by one/);
    expect(listBookings(w.ctx)).toEqual([]);
  });
});
