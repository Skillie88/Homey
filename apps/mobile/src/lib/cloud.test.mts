// .mts on purpose: the app tsconfig (no Node types) skips it, vitest still picks it up: `npx vitest run --root apps/mobile`.
import { describe, expect, it } from 'vitest';

import { fetchIcal } from './cloud';

const CAL = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';

/** A fetch that records what it was asked and answers as `answer` says, from the address `url`. */
function fakeFetch(answer: { body?: string; status?: number; url?: string } = {}) {
  const asked: string[] = [];
  const f = (async (input: string) => {
    asked.push(input);
    const res = new Response(answer.body ?? CAL, { status: answer.status ?? 200 });
    Object.defineProperty(res, 'url', { value: answer.url ?? input });
    return res;
  }) as unknown as typeof fetch;
  return { f, asked };
}

describe('the phone reads only the platforms’ calendars', () => {
  it('never asks another address', async () => {
    for (const link of ['https://airbnb.xyz/calendar/ical/1.ics', 'https://192.168.1.1/cal.ics', 'https://calendar.google.com/x.ics', 'http://admin.booking.com/x']) {
      const { f, asked } = fakeFetch();
      await expect(fetchIcal(link, { fetch: f })).rejects.toMatchObject({ code: expect.stringMatching(/calendar_host|invalid_url/) });
      expect(asked, link).toEqual([]);
    }
  });

  it('refuses what a redirect led to, and what is not a whole calendar', async () => {
    await expect(fetchIcal('https://admin.booking.com/x.ics', { fetch: fakeFetch({ url: 'http://192.168.1.1/' }).f })).rejects.toMatchObject({ code: 'calendar_host' });
    await expect(fetchIcal('https://admin.booking.com/x.ics', { fetch: fakeFetch({ body: '<html>BEGIN:VCALENDAR</html>' }).f })).rejects.toMatchObject({ code: 'not_a_calendar' });
    await expect(fetchIcal('https://admin.booking.com/x.ics', { fetch: fakeFetch({ body: `BEGIN:VCALENDAR\r\n${'x'.repeat(2.2e6)}\r\nEND:VCALENDAR` }).f })).rejects.toMatchObject({ code: 'calendar_too_large' });
    expect(await fetchIcal('https://www.airbnb.co.uk/calendar/ical/1.ics', { fetch: fakeFetch().f })).toBe(CAL);
  });
});
