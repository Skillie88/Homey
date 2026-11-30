// .mts on purpose: the app tsconfig (no Node types) skips it, vitest still picks it up: `npx vitest run --root apps/mobile`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CloudError, cloudErrorKey, feedErrorKey, fetchIcal, rpc } from './cloud';

const en = JSON.parse(readFileSync(join(__dirname, '../i18n/cloud.en.json'), 'utf8')) as Record<string, string>;
const text = (e: unknown) => en[cloudErrorKey(e).replace(/^cloud\./, '')];

/** A server that answers every request with `status` and `body`, and records the tokens it was sent. */
function server(answers: Array<{ status: number; body: unknown }>) {
  const tokens: string[] = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    tokens.push(String((init.headers as Record<string, string>).Authorization));
    const a = answers.shift() ?? { status: 200, body: { ok: true } };
    return new Response(JSON.stringify(a.body), { status: a.status });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, tokens };
}
const failure = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);

describe('what the owner reads when a Cloud call fails', () => {
  it('never the server text: a short sentence for each known code, one general sentence for the rest', async () => {
    const cases: Array<[number, unknown, RegExp]> = [
      [500, { code: '57014', message: 'canceling statement due to statement timeout' }, /busy/],
      [401, { code: 'PGRST301', message: 'JWT expired' }, /signed out/],
      [404, { code: 'PT404', message: 'room_not_found' }, /room is not in Cloud/],
      [403, { code: 'PT403', message: 'not_a_member' }, /no access/],
      [409, { error: 'subscription_active' }, /payment still runs/],
      [409, { code: 'PT409', message: 'property_deleted' }, /deleted this guesthouse/],
      [400, { code: '22P02', message: 'invalid input syntax for type uuid: "x"' }, /Something went wrong/],
      [502, 'Bad gateway', /busy/],
    ];
    for (const [status, body, sentence] of cases) {
      const e = await failure(rpc({ url: 'https://x.test', anonKey: 'k', accessToken: 't', fetch: server([{ status, body }]).fetch }, 'f'));
      expect(e).toBeInstanceOf(CloudError);
      expect(text(e)).toMatch(sentence);
      // The server's own words are kept for support only.
      if (typeof body === 'object' && body && 'message' in body) expect((e as Error).message).toBe((body as { message: string }).message);
    }
    expect(text(new CloudError('network', 'No connection to the server', 0))).toMatch(/No internet/);
    expect(text(new Error('anything'))).toMatch(/Something went wrong/);
  });

  it('a token that ran out on the server clock: once more with a new one, then the answer', async () => {
    const s = server([{ status: 401, body: { code: 'PGRST301', message: 'JWT expired' } }, { status: 200, body: { accepted: 1 } }]);
    const answer = await rpc({ url: 'https://x.test', anonKey: 'k', accessToken: 'old', refresh: async () => 'new', fetch: s.fetch }, 'sync_push');
    expect(answer).toEqual({ accepted: 1 });
    expect(s.tokens).toEqual(['Bearer old', 'Bearer new']);
    // Still refused with the new one: signed out, and no endless retrying.
    const again = server([{ status: 401, body: { code: 'PGRST301', message: 'JWT expired' } }, { status: 401, body: { code: 'PGRST301', message: 'JWT expired' } }]);
    const e = await failure(rpc({ url: 'https://x.test', anonKey: 'k', accessToken: 'old', refresh: async () => 'new', fetch: again.fetch }, 'f'));
    expect((e as CloudError).code).toBe('session_expired');
    expect(again.tokens).toHaveLength(2);
  });

  it('every sentence the mapping can give exists', () => {
    for (const code of ['network', 'timeout', 'server_busy', 'session_expired', 'not_a_member', 'owner_only', 'property_already_claimed', 'property_unavailable', 'property_deleted', 'subscription_active', 'subscription_lapsed', 'room_not_found', 'room_not_synced', 'other_account', 'account_changed', 'demo', 'otp_expired', 'over_email_send_rate_limit', 'invalid_url', 'calendar_host', 'calendar_too_large', 'not_a_calendar', 'calendar_timeout', 'calendar_unreachable', 'whatever']) {
      expect(text(new CloudError(code, code, 400)), code).toBeTruthy();
    }
  });
});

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

  it('a calendar that cannot be read: its own sentence, also from what a feed stored', async () => {
    const e = await failure(fetchIcal('https://admin.booking.com/x.ics', { fetch: fakeFetch({ status: 404 }).f }));
    expect((e as CloudError).code).toBe('calendar_unreachable');
    expect(text(e)).toMatch(/platform did not give/);
    // The feed keeps the text (synced, for support); the owner reads the sentence for it.
    const stored = (e as Error).message;
    expect(stored).toBe('The calendar could not be loaded (404)');
    expect(en[feedErrorKey(stored)!.replace(/^cloud\./, '')]).toBe(text(e));
    expect(feedErrorKey('Only calendar links from Booking.com, Airbnb and Agoda can be read')).toBe('cloud.err_calendar_host');
    expect(feedErrorKey('something else')).toBeNull();
  });
});
