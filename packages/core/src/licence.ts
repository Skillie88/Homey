import { ed25519 } from '@noble/curves/ed25519.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

/**
 * Cloud licence tokens. Issued by the website (signed with an Ed25519 key that never leaves the
 * server) and verified on the phone with the public key compiled into the app, so the check works
 * with no internet at all.
 *
 * Token = base64url(payload JSON) + "." + base64url(signature over those payload bytes).
 *
 * Policy (the part that matters to an owner):
 *  - valid token                      → active: Cloud features on.
 *  - up to 30 days past `validUntil`  → grace: still on, the phone was simply offline; it syncs when it can.
 *  - later than that                  → lapsed: Cloud features off.
 *  - plan "free", no token, bad token → free.
 * In every state the local app keeps working in full and all data stays readable and exportable.
 * A licence never locks data; it only switches Cloud features on or off.
 */

export type LicencePlan = 'free' | 'cloud' | 'pro';
export type LicenceState = 'active' | 'grace' | 'lapsed' | 'free';

export interface LicencePayload {
  v: 1;
  propertyId: string;
  plan: LicencePlan;
  /** Subscription status as reported by the billing provider (active, trialing, past_due, canceled …). */
  status: string;
  issuedAt: string;
  validUntil: string;
  /** End of the paid period, for "paid until" (validUntil is at most 30 days away). Absent in older tokens and on plan "free". */
  paidUntil?: string;
  /** The owner chose to stop Cloud: it ends at this moment. Null when it renews. */
  stopsAt?: string | null;
}

export const LICENCE_GRACE_DAYS = 30;
const DAY_MS = 86_400_000;

export interface LicenceCheck {
  plan: LicencePlan;
  state: LicenceState;
  /** Sync, automatic backup, staff accounts, e-mail import. */
  cloudWritesAllowed: boolean;
  /** Always true: local data and exports are never locked by a licence. */
  localAccess: true;
  /** Always true: an owner can always take their data out, also after the subscription ended. */
  exportAllowed: true;
  /** Why Cloud features are off, as an i18n-friendly code. */
  readOnlyReason?: 'no_token' | 'invalid_token' | 'wrong_property' | 'subscription_ended' | 'licence_expired';
  validUntil?: string;
  /** End of the offline grace period. */
  graceUntil?: string;
  payload?: LicencePayload;
}

// ---------------------------------------------------------------- encoding

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) out += B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) out += B64[c & 63];
  }
  return out;
}

export function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let n = 0;
  for (const ch of text) {
    acc = (acc << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, n);
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^([0-9a-fA-F]{2})+$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function utf8Decode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  try {
    return decodeURIComponent(escape(s));
  } catch {
    return s;
  }
}

// ------------------------------------------------------------- server side

/** Public key (hex) for a 32-byte Ed25519 private key (hex). */
export function licencePublicKey(privateKeyHex: string): string {
  const key = hexToBytes(privateKeyHex);
  if (!key || key.length !== 32) throw new Error('Licence signing key must be 32 bytes of hex');
  return toHex(ed25519.getPublicKey(key));
}

/** Sign a licence. Runs on the server only; the private key must never be shipped in an app or page. */
export function signLicence(payload: LicencePayload, privateKeyHex: string): string {
  const key = hexToBytes(privateKeyHex);
  if (!key || key.length !== 32) throw new Error('Licence signing key must be 32 bytes of hex');
  const body = utf8ToBytes(JSON.stringify(payload));
  return `${toBase64Url(body)}.${toBase64Url(ed25519.sign(body, key))}`;
}

/**
 * What the licence server puts in a token.
 *  - A subscription that grants Cloud gets `validUntil = min(current period end, now + 30 days)`, so a
 *    phone that comes online at least occasionally always holds a fresh token, and one that does not
 *    still has the 30-day grace period after it.
 *  - Anything else is issued as plan "free" (data stays readable and exportable).
 * Whether a subscription grants Cloud is not decided here: it is the row's `grants_cloud`, computed by
 * Postgres (supabase/migrations/0017_cloud_payments.sql), the same value the server's gates read.
 */
export function buildLicencePayload(
  input: { propertyId: string; plan: string | null; status: string | null; grantsCloud: boolean | null | undefined; currentPeriodEnd: string | null; cancelAt?: string | null },
  nowIso: string,
): LicencePayload {
  const now = Date.parse(nowIso);
  const periodEnd = input.currentPeriodEnd ? Date.parse(input.currentPeriodEnd) : NaN;
  const live = input.grantsCloud === true && (input.plan === 'cloud' || input.plan === 'pro');
  if (!live || !Number.isFinite(periodEnd) || periodEnd <= now) {
    return { v: 1, propertyId: input.propertyId, plan: 'free', status: input.status ?? 'none', issuedAt: nowIso, validUntil: nowIso };
  }
  const validUntil = new Date(Math.min(periodEnd, now + LICENCE_GRACE_DAYS * DAY_MS)).toISOString();
  const stopsAt = input.cancelAt && Number.isFinite(Date.parse(input.cancelAt)) ? new Date(input.cancelAt).toISOString() : null;
  return { v: 1, propertyId: input.propertyId, plan: input.plan as LicencePlan, status: input.status ?? 'none', issuedAt: nowIso, validUntil, paidUntil: new Date(periodEnd).toISOString(), stopsAt };
}

// ------------------------------------------------------------- device side

const off = (reason: NonNullable<LicenceCheck['readOnlyReason']>, extra: Partial<LicenceCheck> = {}): LicenceCheck => ({
  plan: 'free',
  state: 'free',
  cloudWritesAllowed: false,
  localAccess: true,
  exportAllowed: true,
  readOnlyReason: reason,
  ...extra,
});

function parsePayload(bytes: Uint8Array): LicencePayload | null {
  try {
    const p = JSON.parse(utf8Decode(bytes)) as Partial<LicencePayload>;
    if (p.v !== 1 || typeof p.propertyId !== 'string' || typeof p.status !== 'string') return null;
    if (p.plan !== 'free' && p.plan !== 'cloud' && p.plan !== 'pro') return null;
    if (typeof p.issuedAt !== 'string' || typeof p.validUntil !== 'string') return null;
    if (!Number.isFinite(Date.parse(p.issuedAt)) || !Number.isFinite(Date.parse(p.validUntil))) return null;
    return p as LicencePayload;
  } catch {
    return null;
  }
}

export interface VerifyOptions {
  /** When given, a token issued for another property is rejected. */
  propertyId?: string;
  /**
   * Latest time this device has ever observed (persisted by the host). Setting the phone's clock
   * back cannot stretch a licence: the effective time never goes below this or below `issuedAt`.
   */
  lastSeenIso?: string | null;
}

/**
 * Verify a licence token offline and decide what is switched on.
 * Never throws: anything unreadable, unsigned or tampered with is simply treated as the free plan.
 */
export function verifyLicence(token: string | null | undefined, publicKeyHex: string, nowIso: string, opts: VerifyOptions = {}): LicenceCheck {
  if (!token) return off('no_token');
  const [bodyPart, sigPart, ...rest] = token.split('.');
  const body = bodyPart ? fromBase64Url(bodyPart) : null;
  const sig = sigPart ? fromBase64Url(sigPart) : null;
  const key = hexToBytes(publicKeyHex);
  if (rest.length > 0 || !body || !sig || !key || key.length !== 32 || sig.length !== 64) return off('invalid_token');
  let ok = false;
  try {
    ok = ed25519.verify(sig, body, key);
  } catch {
    ok = false;
  }
  if (!ok) return off('invalid_token');
  const payload = parsePayload(body);
  if (!payload) return off('invalid_token');
  if (opts.propertyId && payload.propertyId !== opts.propertyId) return off('wrong_property');
  if (payload.plan === 'free') return off('subscription_ended', { payload });

  const issued = Date.parse(payload.issuedAt);
  const validUntil = Date.parse(payload.validUntil);
  const graceUntil = validUntil + LICENCE_GRACE_DAYS * DAY_MS;
  const lastSeen = opts.lastSeenIso ? Date.parse(opts.lastSeenIso) : NaN;
  // A clock set back before the token was issued (or before a time we already saw) gains nothing.
  const now = Math.max(Date.parse(nowIso), issued, Number.isFinite(lastSeen) ? lastSeen : -Infinity);
  const common = { plan: payload.plan, localAccess: true as const, exportAllowed: true as const, payload, validUntil: payload.validUntil, graceUntil: new Date(graceUntil).toISOString() };

  if (now <= validUntil) return { ...common, state: 'active', cloudWritesAllowed: true };
  if (now <= graceUntil) return { ...common, state: 'grace', cloudWritesAllowed: true };
  return { ...common, state: 'lapsed', cloudWritesAllowed: false, readOnlyReason: 'licence_expired' };
}

/** The later of two instants; the host stores this as `lastSeenIso` each time the app is opened. */
export function latestSeen(previousIso: string | null | undefined, nowIso: string): string {
  if (!previousIso) return nowIso;
  return Date.parse(previousIso) > Date.parse(nowIso) ? previousIso : nowIso;
}
