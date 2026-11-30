import { describe, expect, it } from 'vitest';
import { type LicencePayload, buildLicencePayload, fromBase64Url, latestSeen, licencePublicKey, signLicence, toBase64Url, verifyLicence } from '../src/licence';

const PRIVATE = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'; // RFC 8032 test vector 1
const PUBLIC = licencePublicKey(PRIVATE);
const OTHER_PUBLIC = licencePublicKey('4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb');

const payload = (over: Partial<LicencePayload> = {}): LicencePayload => ({
  v: 1,
  propertyId: 'prop-1',
  plan: 'cloud',
  status: 'active',
  issuedAt: '2027-01-01T00:00:00.000Z',
  validUntil: '2027-01-31T00:00:00.000Z',
  ...over,
});
const token = (over: Partial<LicencePayload> = {}) => signLicence(payload(over), PRIVATE);

describe('licence', () => {
  it('derives the RFC 8032 public key and round-trips base64url', () => {
    expect(PUBLIC).toBe('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
    for (const len of [0, 1, 2, 3, 4, 31, 64]) {
      const bytes = Uint8Array.from({ length: len }, (_, i) => (i * 37 + 5) & 0xff);
      expect(Array.from(fromBase64Url(toBase64Url(bytes))!)).toEqual(Array.from(bytes));
    }
    expect(fromBase64Url('not base64!')).toBeNull();
  });

  it('valid token: active, Cloud on', () => {
    const r = verifyLicence(token(), PUBLIC, '2027-01-15T10:00:00Z', { propertyId: 'prop-1' });
    expect(r).toMatchObject({ plan: 'cloud', state: 'active', cloudWritesAllowed: true, localAccess: true, exportAllowed: true });
    expect(r.readOnlyReason).toBeUndefined();
    expect(r.graceUntil).toBe('2027-03-02T00:00:00.000Z');
  });

  it('up to 30 days past validUntil (phone offline): grace, still on', () => {
    expect(verifyLicence(token(), PUBLIC, '2027-01-31T00:00:01Z')).toMatchObject({ state: 'grace', cloudWritesAllowed: true });
    expect(verifyLicence(token(), PUBLIC, '2027-03-01T23:59:59Z')).toMatchObject({ state: 'grace', cloudWritesAllowed: true });
  });

  it('more than 30 days past validUntil: lapsed, Cloud off, local data never locked', () => {
    const r = verifyLicence(token(), PUBLIC, '2027-03-02T00:00:01Z');
    expect(r).toMatchObject({ plan: 'cloud', state: 'lapsed', cloudWritesAllowed: false, readOnlyReason: 'licence_expired', localAccess: true, exportAllowed: true });
  });

  it('subscription ended: the server issues plan free; data stays readable and exportable', () => {
    const r = verifyLicence(token({ plan: 'free', status: 'canceled' }), PUBLIC, '2027-01-02T00:00:00Z');
    expect(r).toMatchObject({ plan: 'free', state: 'free', cloudWritesAllowed: false, readOnlyReason: 'subscription_ended', localAccess: true, exportAllowed: true });
  });

  it('no token, garbage, wrong key or a tampered payload are all treated as free', () => {
    expect(verifyLicence(null, PUBLIC, '2027-01-02T00:00:00Z')).toMatchObject({ state: 'free', readOnlyReason: 'no_token' });
    expect(verifyLicence('', PUBLIC, '2027-01-02T00:00:00Z')).toMatchObject({ state: 'free', readOnlyReason: 'no_token' });
    for (const bad of ['abc', 'a.b.c', '!!!.???', `${token()}x`, token().split('.')[0]]) {
      expect(verifyLicence(bad, PUBLIC, '2027-01-02T00:00:00Z')).toMatchObject({ state: 'free', cloudWritesAllowed: false, readOnlyReason: 'invalid_token' });
    }
    expect(verifyLicence(token(), OTHER_PUBLIC, '2027-01-02T00:00:00Z')).toMatchObject({ state: 'free', readOnlyReason: 'invalid_token' });
    expect(verifyLicence(token(), 'zz', '2027-01-02T00:00:00Z')).toMatchObject({ state: 'free', readOnlyReason: 'invalid_token' });

    // Extend validity by ten years while keeping the original signature.
    const [, sig] = token().split('.');
    const forged = `${toBase64Url(new TextEncoder().encode(JSON.stringify(payload({ validUntil: '2037-01-31T00:00:00.000Z' }))))}.${sig}`;
    expect(verifyLicence(forged, PUBLIC, '2027-01-02T00:00:00Z')).toMatchObject({ state: 'free', readOnlyReason: 'invalid_token' });

    // Correctly signed but structurally wrong payloads.
    const signRaw = (obj: unknown) => signLicence(obj as LicencePayload, PRIVATE);
    expect(verifyLicence(signRaw({ ...payload(), plan: 'enterprise' }), PUBLIC, '2027-01-02T00:00:00Z').state).toBe('free');
    expect(verifyLicence(signRaw({ ...payload(), validUntil: 'soon' }), PUBLIC, '2027-01-02T00:00:00Z').state).toBe('free');
    expect(verifyLicence(signRaw({ ...payload(), v: 2 }), PUBLIC, '2027-01-02T00:00:00Z').state).toBe('free');
  });

  it('a token for another property is rejected', () => {
    expect(verifyLicence(token(), PUBLIC, '2027-01-02T00:00:00Z', { propertyId: 'prop-2' })).toMatchObject({ state: 'free', readOnlyReason: 'wrong_property' });
  });

  it('clock rollback does not extend validity or grace', () => {
    // Clock set to before the token was issued: time is clamped to issuedAt, nothing gained, nothing broken.
    expect(verifyLicence(token(), PUBLIC, '2020-01-01T00:00:00Z')).toMatchObject({ state: 'active' });
    // The app saw 5 March (lapsed). Winding the clock back to January does not revive the licence.
    const lastSeen = latestSeen('2027-02-10T00:00:00Z', '2027-03-05T00:00:00Z');
    expect(lastSeen).toBe('2027-03-05T00:00:00Z');
    expect(verifyLicence(token(), PUBLIC, '2027-01-10T00:00:00Z', { lastSeenIso: lastSeen })).toMatchObject({ state: 'lapsed', cloudWritesAllowed: false });
    // Seen during grace, clock wound back into the valid window: still grace, with the same fixed end.
    const r = verifyLicence(token(), PUBLIC, '2027-01-10T00:00:00Z', { lastSeenIso: '2027-02-15T00:00:00Z' });
    expect(r).toMatchObject({ state: 'grace', graceUntil: '2027-03-02T00:00:00.000Z' });
    // lastSeen never moves backwards.
    expect(latestSeen('2027-03-05T00:00:00Z', '2027-01-01T00:00:00Z')).toBe('2027-03-05T00:00:00Z');
    expect(latestSeen(null, '2027-01-01T00:00:00Z')).toBe('2027-01-01T00:00:00Z');
  });

  it('server payload: validUntil is the period end, capped at now + 30 days; anything that does not grant Cloud is free', () => {
    const now = '2027-01-01T00:00:00.000Z';
    expect(buildLicencePayload({ propertyId: 'p', plan: 'cloud', status: 'active', grantsCloud: true, currentPeriodEnd: '2027-01-20T00:00:00.000Z' }, now)).toMatchObject({ plan: 'cloud', validUntil: '2027-01-20T00:00:00.000Z' });
    expect(buildLicencePayload({ propertyId: 'p', plan: 'cloud', status: 'active', grantsCloud: true, currentPeriodEnd: '2028-01-01T00:00:00.000Z' }, now)).toMatchObject({ plan: 'cloud', validUntil: '2027-01-31T00:00:00.000Z' });
    expect(buildLicencePayload({ propertyId: 'p', plan: 'pro', status: 'trialing', grantsCloud: true, currentPeriodEnd: '2027-01-08T00:00:00.000Z' }, now).plan).toBe('pro');
    for (const sub of [
      { plan: 'cloud', status: 'canceled', grantsCloud: false, currentPeriodEnd: '2027-06-01T00:00:00.000Z' },
      { plan: 'cloud', status: 'active', grantsCloud: true, currentPeriodEnd: '2026-12-01T00:00:00.000Z' },
      { plan: 'cloud', status: 'active', grantsCloud: true, currentPeriodEnd: null },
      { plan: null, status: null, grantsCloud: null, currentPeriodEnd: null },
      { plan: 'gold', status: 'active', grantsCloud: true, currentPeriodEnd: '2027-06-01T00:00:00.000Z' },
      // A price that is not ours: the row says plan "free", status "active", and grants nothing.
      { plan: 'free', status: 'active', grantsCloud: false, currentPeriodEnd: '2027-06-01T00:00:00.000Z' },
      // A database without 0017 has no grants_cloud: nothing is granted rather than guessed.
      { plan: 'cloud', status: 'active', grantsCloud: undefined, currentPeriodEnd: '2027-06-01T00:00:00.000Z' },
    ]) {
      expect(buildLicencePayload({ propertyId: 'p', ...sub }, now)).toMatchObject({ plan: 'free', validUntil: now });
    }
    // The screens say until when it is paid, and when it stops after "stop at the end of the period":
    // the real period end, not the token's own 30-day limit.
    expect(buildLicencePayload({ propertyId: 'p', plan: 'cloud', status: 'active', grantsCloud: true, currentPeriodEnd: '2027-12-01T00:00:00.000Z', cancelAt: null }, now)).toMatchObject({ validUntil: '2027-01-31T00:00:00.000Z', paidUntil: '2027-12-01T00:00:00.000Z', stopsAt: null });
    expect(buildLicencePayload({ propertyId: 'p', plan: 'cloud', status: 'active', grantsCloud: true, currentPeriodEnd: '2027-01-20T00:00:00.000Z', cancelAt: '2027-01-20T00:00:00.000Z' }, now)).toMatchObject({ validUntil: '2027-01-20T00:00:00.000Z', paidUntil: '2027-01-20T00:00:00.000Z', stopsAt: '2027-01-20T00:00:00.000Z' });
    // End to end: what the server issues is what the phone accepts.
    const issued = signLicence(buildLicencePayload({ propertyId: 'p', plan: 'cloud', status: 'active', grantsCloud: true, currentPeriodEnd: '2027-02-01T00:00:00.000Z' }, now), PRIVATE);
    expect(verifyLicence(issued, PUBLIC, '2027-01-15T00:00:00Z', { propertyId: 'p' }).state).toBe('active');
  });
});
