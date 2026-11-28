import { describe, expect, it } from 'vitest';
import { calendarFeed, parseIcal } from '../src';

const NOW = '2026-11-28T09:15:42.123Z';
const back = (text: string) => parseIcal(text).map((b) => ({ id: b.uid.replace(/@homesty$/, ''), start: b.start, end: b.end, summary: b.summary }));

describe('calendarFeed (iCal export)', () => {
  it('parses back to the same ranges, with exclusive end dates and nothing but "Not available"', () => {
    const ranges = [
      { id: 'b2', start: '2026-12-10', end: '2026-12-12' },
      { id: 'b1', start: '2026-12-01', end: '2026-12-04' },
    ];
    const text = calendarFeed(ranges, { name: 'Homesty', now: NOW });
    expect(back(text)).toEqual([
      { id: 'b1', start: '2026-12-01', end: '2026-12-04', summary: 'Not available' },
      { id: 'b2', start: '2026-12-10', end: '2026-12-12', summary: 'Not available' },
    ]);
    expect(text).toContain('DTSTART;VALUE=DATE:20261201\r\nDTEND;VALUE=DATE:20261204\r\n');
    expect(text).toContain('DTSTAMP:20261128T091542Z\r\n');
    expect(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:')).toBe(true);
    expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);
    // CRLF only: no bare line feeds.
    expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('keeps overlapping and adjacent ranges as they are, drops invalid ones and repeated ids', () => {
    const ranges = [
      { id: 'a', start: '2026-12-01', end: '2026-12-03' },
      { id: 'b', start: '2026-12-03', end: '2026-12-05' }, // adjacent: b starts the day a leaves
      { id: 'c', start: '2026-12-02', end: '2026-12-06' }, // overlaps both
      { id: 'a', start: '2027-01-01', end: '2027-01-02' }, // same id again: written once
      { id: 'd', start: '2026-12-08', end: '2026-12-08' }, // no nights
      { id: 'e', start: '2026-02-30', end: '2026-03-02' }, // not a date
    ];
    expect(back(calendarFeed(ranges, { name: 'x', now: NOW })).map((r) => `${r.id} ${r.start} ${r.end}`)).toEqual([
      'a 2026-12-01 2026-12-03',
      'c 2026-12-02 2026-12-06',
      'b 2026-12-03 2026-12-05',
    ]);
  });

  it('an empty calendar is still a valid calendar', () => {
    const text = calendarFeed([], { name: 'Homesty', now: NOW });
    expect(text).toContain('BEGIN:VCALENDAR');
    expect(text).not.toContain('BEGIN:VEVENT');
    expect(parseIcal(text)).toEqual([]);
  });

  it('folds long lines at 75 octets without splitting a character, and escapes the name', () => {
    const name = 'පාම් රෙස්ට්, කාමර; අංක 1 — '.repeat(4);
    const text = calendarFeed([{ id: 'x'.repeat(120), start: '2026-12-01', end: '2026-12-02' }], { name, now: NOW });
    for (const line of text.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(text).not.toContain('\uFFFD');
    const unfolded = text.replace(/\r\n /g, '');
    expect(unfolded).toContain(`X-WR-CALNAME:${name.replace(/,/g, '\\,').replace(/;/g, '\\;')}\r\n`);
    expect(back(text)).toEqual([{ id: 'x'.repeat(120), start: '2026-12-01', end: '2026-12-02', summary: 'Not available' }]);
  });
});
