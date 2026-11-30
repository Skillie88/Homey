import { describe, expect, it } from 'vitest';
import { calendarLink, isCalendarHost, isCalendarText, setIcalFeed } from '../src';
import { world } from './helpers';

describe('which calendar links may be read', () => {
  it('takes the platforms’ own https links', () => {
    for (const link of [
      'https://admin.booking.com/hotel/hoteladmin/ical.html?t=4c3b1a2f-9e8d-4c7b-a6f5-1234567890ab',
      'https://ical.booking.com/v1/export?t=abc',
      'https://www.airbnb.com/calendar/ical/12345678.ics?s=abcdef',
      'https://www.airbnb.co.uk/calendar/ical/12345678.ics?s=abcdef',
      'https://www.airbnb.com.au/calendar/ical/1.ics',
      'https://airbnb.de/calendar/ical/1.ics',
      'https://ycs.agoda.com/en-us/api/ical/12345?key=abcdef',
      'https://homesty.app/ical/abc.ics',
      'https://WWW.AIRBNB.COM./calendar/ical/1.ics',
    ]) {
      expect(calendarLink(link)?.hostname, link).toBeTruthy();
    }
  });

  it('refuses every other address', () => {
    for (const link of [
      'http://admin.booking.com/ical.html',
      'https://airbnb.xyz/calendar/ical/1.ics',
      'https://airbnb.co/calendar/ical/1.ics',
      'https://www.airbnb.com.evil.example/calendar.ics',
      'https://evilbooking.com/ical',
      'https://booking.com.evil.example/ical',
      'https://calendar.google.com/calendar/ical/abc/basic.ics',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/x.ics',
      'https://user:pw@admin.booking.com/ical',
      'https://admin.booking.com:8443/ical',
      'ftp://admin.booking.com/ical',
      'file:///etc/passwd',
      'not a link',
      '',
    ]) {
      expect(calendarLink(link), link).toBeNull();
    }
    expect(isCalendarHost('airbnb.xyz')).toBe(false);
    expect(isCalendarHost('www.airbnb.fr')).toBe(true);
  });

  it('a calendar is a whole VCALENDAR, not a page or half a file', () => {
    expect(isCalendarText('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n')).toBe(true);
    expect(isCalendarText('﻿begin:vcalendar\nend:vcalendar')).toBe(true);
    expect(isCalendarText('<html>BEGIN:VCALENDAR END:VCALENDAR</html>')).toBe(false);
    expect(isCalendarText('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x')).toBe(false);
    expect(isCalendarText('')).toBe(false);
  });

  it('a link from elsewhere is not even stored', () => {
    const w = world('2026-11-27');
    const bcom = w.channel('booking_com');
    expect(() => setIcalFeed(w.ctx, { channelId: bcom, roomId: w.rooms.lkr, url: 'https://airbnb.xyz/x.ics' })).toThrow(/Booking\.com, Airbnb and Agoda/);
    expect(() => setIcalFeed(w.ctx, { channelId: bcom, roomId: w.rooms.lkr, url: 'http://admin.booking.com/x' })).toThrow(/https/);
    expect(setIcalFeed(w.ctx, { channelId: bcom, roomId: w.rooms.lkr, url: 'https://admin.booking.com/x.ics' })).toBeTruthy();
  });
});
