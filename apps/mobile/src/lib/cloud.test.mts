// .mts on purpose: the app tsconfig (no Node types) skips it, vitest still picks it up: `npx vitest run --root apps/mobile`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CloudError, cloudErrorKey, rpc } from './cloud';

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
    for (const code of ['network', 'timeout', 'server_busy', 'session_expired', 'not_a_member', 'owner_only', 'property_already_claimed', 'property_unavailable', 'property_deleted', 'subscription_active', 'subscription_lapsed', 'room_not_found', 'room_not_synced', 'other_account', 'account_changed', 'demo', 'otp_expired', 'over_email_send_rate_limit', 'whatever']) {
      expect(text(new CloudError(code, code, 400)), code).toBeTruthy();
    }
  });
});
