import {
  type Ctx,
  type LicenceCheck,
  type SyncResult,
  isSyncEnabled,
  latestSeen,
  pullNew,
  pushPending,
  verifyLicence,
} from '@homey/core';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { type CloudConfig, CloudError, SubscriptionLapsedError, createSupabaseTransport } from '@/lib/cloud';
import { isWebAccount } from '@/platform/demo';
import { deleteSecret, getSecret, setSecret } from '@/platform/security';

/**
 * Sign-in, licence and sync orchestration for the Cloud plan. Everything here is optional: with no
 * Supabase URL configured (free-plan build) or no session, the app simply stays local.
 */

interface Extra {
  siteUrl?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  licencePublicKey?: string;
  inboundDomain?: string;
  store?: string;
}
export const extra = (Constants.expoConfig?.extra ?? {}) as Extra;
export const cloudConfigured = !!extra.supabaseUrl && !!extra.supabaseAnonKey;
/**
 * The build that Google Play distributes. Google does not allow an app from its store to lead to
 * a payment page outside it, so this build shows the plan and its status, and no way to buy.
 */
export const playBuild = extra.store === 'play';
/** The website's address. The browser build is served by the website itself, so there it is the page's own origin. */
export const siteUrl = (): string => extra.siteUrl || (Platform.OS === 'web' ? (globalThis.location?.origin ?? '') : '');
/** Reading bookings from forwarded e-mails exists only where an address for them has been set up. */
export const importConfigured = !!extra.inboundDomain;
/** The browser build with an account behind it: the visitor signs in on the website and works in their own guesthouse. */
export const webAccount = isWebAccount && cloudConfigured;

const SESSION_KEY = 'homey_cloud_session_v1';
const LICENCE_KEY = 'homey_licence_token_v1';
const SEEN_KEY = 'homey_last_seen_v1';

export interface Session {
  accessToken: string;
  refreshToken: string;
  /** Epoch seconds. */
  expiresAt: number;
  userId: string;
  email: string;
}

interface AuthResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: { id: string; email: string };
}

async function auth<T>(path: string, body: unknown, bearer?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${extra.supabaseUrl}/auth/v1/${path}`, {
      method: 'POST',
      headers: { apikey: extra.supabaseAnonKey ?? '', 'Content-Type': 'application/json', ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new CloudError('network', 'No connection', 0);
  }
  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) throw new CloudError(String(data.error_code ?? data.code ?? 'auth_failed'), String(data.msg ?? data.error_description ?? data.message ?? 'Sign-in failed'), res.status);
  return data as T;
}

const toSession = (r: AuthResponse): Session => ({
  accessToken: r.access_token,
  refreshToken: r.refresh_token,
  expiresAt: Math.floor(Date.now() / 1000) + r.expires_in,
  userId: r.user.id,
  email: r.user.email,
});

/**
 * Where the session lives. On a phone: the Android Keystore. In the browser: the place where the
 * website keeps its own sign-in, so that signing in on the site is signing in to the app, and the
 * two never fight over the same refresh token.
 */
const web = Platform.OS === 'web';
const SITE_SESSION_KEY = (() => {
  try {
    return `sb-${new URL(extra.supabaseUrl ?? '').hostname.split('.')[0]}-auth-token`;
  } catch {
    return '';
  }
})();

export async function getSession(): Promise<Session | null> {
  try {
    if (web) {
      const s = JSON.parse(globalThis.localStorage?.getItem(SITE_SESSION_KEY) ?? 'null') as { access_token?: string; refresh_token?: string; expires_at?: number; user?: { id?: string; email?: string } } | null;
      if (!s?.access_token || !s.refresh_token || !s.user?.id) return null;
      return { accessToken: s.access_token, refreshToken: s.refresh_token, expiresAt: s.expires_at ?? 0, userId: s.user.id, email: s.user.email ?? '' };
    }
    const raw = await getSecret(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

async function saveSession(next: Session): Promise<void> {
  if (!web) return setSecret(SESSION_KEY, JSON.stringify(next));
  const before = JSON.parse(globalThis.localStorage?.getItem(SITE_SESSION_KEY) ?? '{}') as Record<string, unknown>;
  globalThis.localStorage?.setItem(
    SITE_SESSION_KEY,
    JSON.stringify({ ...before, access_token: next.accessToken, refresh_token: next.refreshToken, token_type: 'bearer', expires_at: next.expiresAt, expires_in: Math.max(0, next.expiresAt - Math.floor(Date.now() / 1000)), user: before.user ?? { id: next.userId, email: next.email } }),
  );
}

async function dropSession(): Promise<void> {
  if (web) globalThis.localStorage?.removeItem(SITE_SESSION_KEY);
  else await deleteSecret(SESSION_KEY);
}

/** Step 1 of sign-in: Supabase e-mails a 6-digit code (no password to remember or leak). */
export async function requestCode(email: string): Promise<void> {
  await auth('otp', { email: email.trim().toLowerCase(), create_user: true });
}

/** Step 2: exchange the code for a session, stored in the Android Keystore. */
export async function verifyCode(email: string, code: string): Promise<Session> {
  const session = toSession(await auth<AuthResponse>('verify', { type: 'email', email: email.trim().toLowerCase(), token: code.trim() }));
  await saveSession(session);
  return session;
}

export async function signOut(): Promise<void> {
  const s = await getSession();
  if (s) await auth('logout', {}, s.accessToken).catch(() => undefined);
  await dropSession();
  await deleteSecret(LICENCE_KEY);
}

/** A valid access token, refreshed when it is about to expire. Throws `not_signed_in` without a session. */
async function freshToken(): Promise<string> {
  const s = await getSession();
  if (!s) throw new CloudError('not_signed_in', 'Sign in first', 401);
  if (s.expiresAt - 60 > Date.now() / 1000) return s.accessToken;
  const next = toSession(await auth<AuthResponse>('token?grant_type=refresh_token', { refresh_token: s.refreshToken }));
  await saveSession(next);
  return next.accessToken;
}

export function cloudConfig(): CloudConfig {
  return { url: extra.supabaseUrl ?? '', anonKey: extra.supabaseAnonKey ?? '', accessToken: freshToken };
}

export interface Membership {
  property_id: string;
  role: 'owner' | 'manager' | 'staff';
  app_user_id: string | null;
}

/** Properties the signed-in account belongs to (a second phone uses this to join). */
export async function fetchMemberships(): Promise<Membership[]> {
  const token = await freshToken();
  const session = await getSession();
  let res: Response;
  try {
    res = await fetch(`${extra.supabaseUrl}/rest/v1/property_members?user_id=eq.${session?.userId}&select=property_id,role,app_user_id`, {
      headers: { apikey: extra.supabaseAnonKey ?? '', Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new CloudError('network', 'No connection', 0);
  }
  if (!res.ok) throw new CloudError(`http_${res.status}`, 'Could not load your properties', res.status);
  return (await res.json()) as Membership[];
}

// ----------------------------------------------------------------- licence

/**
 * Licence state from the stored token, checked offline. The app works for 30 days after the token's
 * validity without contacting the server; after that Cloud features pause and local data stays
 * fully usable and exportable.
 */
export async function licenceState(propertyId: string): Promise<LicenceCheck> {
  const now = new Date().toISOString();
  const seen = latestSeen(await getSecret(SEEN_KEY), now);
  await setSecret(SEEN_KEY, seen);
  return verifyLicence(await getSecret(LICENCE_KEY), extra.licencePublicKey ?? '', now, { propertyId, lastSeenIso: seen });
}

/** Fetch a fresh licence token from the website when online. Failure keeps the stored token. */
export async function refreshLicence(propertyId: string): Promise<LicenceCheck> {
  try {
    const token = await freshToken();
    const res = await fetch(`${extra.siteUrl}/api/licence?property=${encodeURIComponent(propertyId)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) {
      const body = (await res.json()) as { token?: string };
      if (body.token) await setSecret(LICENCE_KEY, body.token);
    }
  } catch {
    /* offline: the stored token and its grace period apply */
  }
  return licenceState(propertyId);
}

// -------------------------------------------------------------------- sync

export type SyncOutcome =
  | { state: 'off' }
  | { state: 'ok'; result: SyncResult }
  | { state: 'read_only'; pulled: number }
  | { state: 'offline' }
  | { state: 'error'; message: string };

let running: Promise<SyncOutcome> | null = null;

/**
 * One sync round. Pushes only while the licence allows Cloud writes; a lapsed subscription still
 * pulls, so the owner's data stays readable and exportable on every device. Never throws.
 */
export function runSync(ctx: Ctx): Promise<SyncOutcome> {
  if (running) return running;
  running = (async (): Promise<SyncOutcome> => {
    if (!cloudConfigured || !isSyncEnabled(ctx.db) || !(await getSession())) return { state: 'off' };
    const transport = createSupabaseTransport(cloudConfig());
    try {
      const licence = await refreshLicence(ctx.propertyId);
      if (!licence.cloudWritesAllowed) {
        const { pulled } = await pullNew(ctx, transport);
        return { state: 'read_only', pulled };
      }
      const pushed = await pushPending(ctx, transport);
      const { pulled, applied } = await pullNew(ctx, transport);
      ctx.db.tx(() => ctx.db.setMeta('last_sync_at', new Date().toISOString()));
      return { state: 'ok', result: { pushed, pulled, applied } };
    } catch (e) {
      if (e instanceof SubscriptionLapsedError) {
        try {
          const { pulled } = await pullNew(ctx, transport);
          return { state: 'read_only', pulled };
        } catch {
          return { state: 'offline' };
        }
      }
      if (e instanceof CloudError && (e.code === 'network' || e.code === 'timeout')) return { state: 'offline' };
      return { state: 'error', message: e instanceof Error ? e.message : String(e) };
    }
  })().finally(() => {
    running = null;
  });
  return running;
}
