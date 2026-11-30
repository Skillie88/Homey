import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { GET } from '@/app/api/ical/route';
import { type Get, type Hop, MAX_BYTES, fetchCalendar, httpsGet, isPublicAddress, publicLookup } from '@/lib/calendarFetch';

const CAL = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';
const enc = new TextEncoder();

/** A fake platform: answers per URL and records what was asked. */
function platform(answers: Record<string, (url: URL) => Partial<Hop> & { status: number }>) {
  const asked: string[] = [];
  let closed = 0;
  const get: Get = async (url) => {
    asked.push(url.href);
    const make = answers[`${url.hostname}${url.pathname}`];
    if (!make) throw new Error(`unexpected request to ${url.href}`);
    const hop = make(url);
    return { location: null, body: (async function* () {})(), close: () => void closed++, ...hop };
  };
  return { get, asked, closed: () => closed };
}
const body = (text: string) => (async function* () {
  yield enc.encode(text);
})();

describe('/api/ical refuses what is not a platform calendar', () => {
  it('only https links on the platforms’ own domains reach the network', async () => {
    for (const link of ['http://admin.booking.com/ical.html', 'https://airbnb.xyz/calendar/ical/1.ics', 'https://169.254.169.254/latest/meta-data/', 'https://calendar.google.com/x.ics', 'https://admin.booking.com:444/x']) {
      const res = await GET(new NextRequest(`http://localhost/api/ical?url=${encodeURIComponent(link)}`));
      expect(res.status, link).toBe(400);
      expect((await res.json()).error).toBe('calendar_host');
    }
  });

  it('a redirect to an address inside the network is never followed', async () => {
    const p = platform({ 'admin.booking.com/r.ics': () => ({ status: 302, location: 'http://169.254.169.254/latest/meta-data/' }) });
    expect(await fetchCalendar('https://admin.booking.com/r.ics', p.get)).toEqual({ ok: false, status: 400, code: 'calendar_host' });
    expect(p.asked).toEqual(['https://admin.booking.com/r.ics']);
    const q = platform({ 'admin.booking.com/r.ics': () => ({ status: 301, location: 'https://evil.example/cal.ics' }) });
    expect((await fetchCalendar('https://admin.booking.com/r.ics', q.get)).ok).toBe(false);
    expect(q.asked).toHaveLength(1);
  });

  it('follows a redirect that stays on the platform, at most three times', async () => {
    const p = platform({
      'admin.booking.com/a.ics': () => ({ status: 302, location: '/b.ics' }),
      'admin.booking.com/b.ics': () => ({ status: 307, location: 'https://ical.booking.com/c.ics' }),
      'ical.booking.com/c.ics': () => ({ status: 200, body: body(CAL) }),
    });
    expect(await fetchCalendar('https://admin.booking.com/a.ics', p.get)).toEqual({ ok: true, text: CAL });
    const loop = platform({ 'admin.booking.com/a.ics': () => ({ status: 302, location: '/a.ics' }) });
    expect(await fetchCalendar('https://admin.booking.com/a.ics', loop.get)).toMatchObject({ ok: false, code: 'calendar_redirects' });
    expect(loop.asked).toHaveLength(4);
  });

  it('stops reading at 2 MB', async () => {
    let sent = 0;
    const p = platform({
      'www.airbnb.com/big.ics': () => ({
        status: 200,
        body: (async function* () {
          yield enc.encode('BEGIN:VCALENDAR\r\n');
          for (let i = 0; i < 3200; i++) {
            sent += 1000;
            yield enc.encode(`X-PAD:${'x'.repeat(992)}\r\n`);
          }
        })(),
      }),
    });
    expect(await fetchCalendar('https://www.airbnb.com/big.ics', p.get)).toEqual({ ok: false, status: 413, code: 'calendar_too_large' });
    expect(sent).toBeLessThan(MAX_BYTES + 2000);
    expect(p.closed()).toBe(1);
  });

  it('gives up after the time limit', async () => {
    const slow: Get = (_url, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    expect(await fetchCalendar('https://ycs.agoda.com/x', slow, 50)).toEqual({ ok: false, status: 504, code: 'calendar_timeout' });
  });

  it('answers only with a whole calendar', async () => {
    const p = platform({
      'admin.booking.com/login': () => ({ status: 200, body: body('<html>login</html>') }),
      'admin.booking.com/half.ics': () => ({ status: 200, body: body('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n') }),
      'admin.booking.com/gone.ics': () => ({ status: 404 }),
    });
    expect(await fetchCalendar('https://admin.booking.com/login', p.get)).toMatchObject({ ok: false, status: 422, code: 'not_a_calendar' });
    expect(await fetchCalendar('https://admin.booking.com/half.ics', p.get)).toMatchObject({ ok: false, code: 'not_a_calendar' });
    expect(await fetchCalendar('https://admin.booking.com/gone.ics', p.get)).toMatchObject({ ok: false, status: 404 });
  });

  it('connects only to public addresses', async () => {
    for (const a of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '::ffff:7f00:1']) expect(isPublicAddress(a), a).toBe(false);
    for (const a of ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946']) expect(isPublicAddress(a), a).toBe(true);
    const answer = (list: Array<{ address: string; family: number }>) =>
      new Promise<unknown>((resolve) =>
        publicLookup(((_h: string, _o: unknown, cb: (e: null, a: typeof list) => void) => cb(null, list)) as never)('admin.booking.com', {}, (err, address) => resolve(err ? (err as NodeJS.ErrnoException).code : address)),
      );
    expect(await answer([{ address: '93.184.216.34', family: 4 }])).toBe('93.184.216.34');
    expect(await answer([{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }])).toBe('PRIVATE_ADDRESS');
    expect(await answer([{ address: '169.254.169.254', family: 4 }])).toBe('PRIVATE_ADDRESS');
  });

  it('the real connection refuses a name that resolves to this machine, before connecting', async () => {
    let connections = 0;
    const server = createServer().on('connection', (s) => {
      connections++;
      s.destroy();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    const signal = AbortSignal.timeout(5000);
    await expect(httpsGet(new URL(`https://localhost:${port}/x.ics`), signal)).rejects.toMatchObject({ code: 'PRIVATE_ADDRESS' });
    await expect(httpsGet(new URL(`https://127.0.0.1:${port}/x.ics`), signal)).rejects.toMatchObject({ code: 'PRIVATE_ADDRESS' });
    server.close();
    expect(connections).toBe(0);
  });
});
