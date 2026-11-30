import { describe, expect, it } from 'vitest';
import {
  EMPTY_FEED_MARK,
  bookingFromBlock,
  cancelBooking,
  createBooking,
  getBooking,
  keepGoneStay,
  listGoneStays,
  listIcalBlocks,
  listIcalFeeds,
  parseIcal,
  saveIcalBlocks,
  setIcalFeed,
} from '../src';
import { guest, world } from './helpers';

const event = (uid: string, from: string, to: string, summary = 'Reserved') =>
  `BEGIN:VEVENT\nUID:${uid}\nDTSTART;VALUE=DATE:${from}\nDTEND;VALUE=DATE:${to}\nSUMMARY:${summary}\nEND:VEVENT`;
const feed = (...events: string[]) => parseIcal(`BEGIN:VCALENDAR\n${events.join('\n')}\nEND:VCALENDAR`);
const FIRST = event('first@airbnb.com', '20261206', '20261207');
const SECOND = event('second@airbnb.com', '20261220', '20261222');

function airbnbHouse() {
  const w = world('2026-11-30');
  const airbnb = w.channel('airbnb');
  setIcalFeed(w.ctx, { channelId: airbnb, roomId: w.rooms.lkr, url: 'https://www.airbnb.com/calendar/ical/1.ics' });
  saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(FIRST, SECOND));
  const ids = listIcalBlocks(w.ctx, { unknownOnly: true }).map((b) => bookingFromBlock(w.ctx, b.id));
  return { w, airbnb, ids };
}

describe('a platform booking that left the platform’s calendar', () => {
  it('is listed once with its dates, never cancelled by itself, until the owner keeps or cancels it', () => {
    const { w, airbnb, ids } = airbnbHouse();
    expect(listGoneStays(w.ctx)).toEqual([]);

    // The second guest cancelled on Airbnb: the next read no longer has it.
    expect(saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(FIRST))).toMatchObject({ removed: 1 });
    expect(listGoneStays(w.ctx)).toEqual([{ bookingId: ids[1], guestName: 'Airbnb guest', roomName: 'Room 1', channelName: 'Airbnb', checkIn: '2026-12-20', checkOut: '2026-12-22' }]);
    expect(getBooking(w.ctx, ids[1]).status).toBe('confirmed');
    // Reading again changes nothing: one notice, not one per read.
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(FIRST));
    expect(listGoneStays(w.ctx)).toHaveLength(1);

    keepGoneStay(w.ctx, ids[1]);
    expect(listGoneStays(w.ctx)).toEqual([]);
    expect(getBooking(w.ctx, ids[1]).status).toBe('confirmed');

    // The first one goes as well; the owner cancels it here.
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(event('other@airbnb.com', '20270110', '20270112')));
    expect(listGoneStays(w.ctx).map((g) => g.bookingId)).toEqual([ids[0]]);
    cancelBooking(w.ctx, ids[0], { reason: 'No longer in the Airbnb calendar' });
    expect(listGoneStays(w.ctx)).toEqual([]);
  });

  it('comes back by itself when the platform shows it again', () => {
    const { w, airbnb, ids } = airbnbHouse();
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(FIRST));
    expect(listGoneStays(w.ctx)).toHaveLength(1);
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(FIRST, SECOND));
    expect(listGoneStays(w.ctx)).toEqual([]);
    expect(listIcalBlocks(w.ctx).find((b) => b.uid === 'second@airbnb.com')?.matched_booking_id).toBe(ids[1]);
  });

  it('a direct booking that a platform only showed as taken, and a stay already over, are not its to report', () => {
    const w = world('2026-11-30');
    const airbnb = w.channel('airbnb');
    setIcalFeed(w.ctx, { channelId: airbnb, roomId: w.rooms.lkr, url: 'https://www.airbnb.com/calendar/ical/1.ics' });
    const direct = createBooking(w.ctx, { guestId: guest(w), roomId: w.rooms.lkr, channelId: w.channel('direct'), checkIn: '2026-12-20', checkOut: '2026-12-22' });
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(FIRST, event('mirror@airbnb.com', '20261220', '20261222', 'Airbnb (Not available)')));
    expect(listIcalBlocks(w.ctx).find((b) => b.uid === 'mirror@airbnb.com')?.matched_booking_id).toBe(direct);
    const [first] = listIcalBlocks(w.ctx, { unknownOnly: true });
    bookingFromBlock(w.ctx, first.id);
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(event('later@airbnb.com', '20270301', '20270302')));
    expect(listGoneStays(w.ctx).map((g) => g.checkIn)).toEqual(['2026-12-06']);
    w.setDate('2026-12-08');
    expect(listGoneStays(w.ctx)).toEqual([]);
  });

  it('an empty calendar is not "everybody cancelled": its nights are kept for a day first', () => {
    const { w, airbnb } = airbnbHouse();
    expect(saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed())).toEqual({ added: 0, changed: 0, removed: 0, held: true });
    expect(listIcalBlocks(w.ctx)).toHaveLength(2);
    expect(listGoneStays(w.ctx)).toEqual([]);
    expect(listIcalFeeds(w.ctx)[0].last_error).toBe(`${EMPTY_FEED_MARK}2026-11-30T06:00:00.000Z`);
    // Only past nights is just as empty.
    expect(saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(event('past@airbnb.com', '20261101', '20261103')))).toMatchObject({ held: true });

    // Still empty a day later: now it counts, and the owner is told.
    w.setDate('2026-12-02');
    expect(saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed())).toMatchObject({ removed: 2 });
    expect(listGoneStays(w.ctx)).toHaveLength(2);
    expect(listIcalFeeds(w.ctx)[0].last_error).toBeNull();
  });

  it('a calendar that has nights again in between starts the day over', () => {
    const { w, airbnb } = airbnbHouse();
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed());
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(FIRST, SECOND));
    expect(listIcalFeeds(w.ctx)[0].last_error).toBeNull();
    w.setDate('2026-12-02');
    expect(saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed())).toMatchObject({ held: true });
    expect(listGoneStays(w.ctx)).toEqual([]);
  });
});

describe('a calendar link that is removed', () => {
  it('no longer blocks its nights, and its bookings are not reported as gone', () => {
    const { w, airbnb } = airbnbHouse();
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(FIRST, SECOND, event('closed@airbnb.com', '20270101', '20270110', 'Airbnb (Not available)')));
    expect(listIcalBlocks(w.ctx)).toHaveLength(3);
    setIcalFeed(w.ctx, { channelId: airbnb, roomId: w.rooms.lkr, url: '' });
    expect(listIcalBlocks(w.ctx)).toEqual([]);
    expect(listGoneStays(w.ctx)).toEqual([]);
    // Linked again: the next read brings the nights back, still explained by their bookings.
    setIcalFeed(w.ctx, { channelId: airbnb, roomId: w.rooms.lkr, url: 'https://www.airbnb.com/calendar/ical/1.ics' });
    saveIcalBlocks(w.ctx, airbnb, w.rooms.lkr, feed(FIRST, SECOND));
    expect(listIcalBlocks(w.ctx, { unknownOnly: true })).toEqual([]);
    expect(listIcalBlocks(w.ctx)).toHaveLength(2);
  });
});
