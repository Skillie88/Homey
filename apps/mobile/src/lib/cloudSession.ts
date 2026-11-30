import {
  type Ctx,
  type Db,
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

import { type CloudConfig, CloudError, SubscriptionLapsedError, cloudErrorFrom, createSupabaseTransport, ensureCalendarLink } from '@/lib/cloud';
import { goToSignIn, isDemo, isWebAccount } from '@/platform/demo';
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

/** The demo's made-up guesthouse never goes online and is never linked to an account: every Cloud call stops here. */
const demoRefusal = () => new CloudError('demo', 'The demo never goes online', 0);

async function auth<T>(path: string, body: unknown, bearer?: string): Promise<T> {
  if (isDemo) throw demoRefusal();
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
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    /* not JSON: the status alone says what went wrong */
  }
  if (!res.ok) throw cloudErrorFrom(res.status, data);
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
 * website keeps its own sign-in (supabase-js), so that signing in on the site is signing in to the
 * app, and the two never fight over the same refresh token.
 *
 * One account at a time, everywhere: the account shown, the token sent, the database open in the
 * browser (`u-<user id>`) and the account a guesthouse is linked to are always the same one.
 *  - A session is always written whole, user and token together (never one user's token with another's id).
 *  - In the browser the app binds itself to the account whose database it opened (`bindAccount`).
 *    When the stored session becomes another account (signed in as someone else, here or in another
 *    tab), the page reloads and opens that account's own database; when it is gone, the website's
 *    sign-in page opens. No Cloud call is ever made with the other account's token meanwhile.
 *  - Each database remembers the account its guesthouse is linked to (`linkedAccount`); signed in as
 *    another account, nothing is synced or claimed and the Cloud screen says which account it is.
 */
const web = Platform.OS === 'web';
const SITE_SESSION_KEY = (() => {
  try {
    return `sb-${new URL(extra.supabaseUrl ?? '').hostname.split('.')[0]}-auth-token`;
  } catch {
    return '';
  }
})();

interface Stored {
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
  user?: { id?: string; email?: string };
  [key: string]: unknown;
}

function readWeb(): Session | null {
  try {
    const s = JSON.parse(globalThis.localStorage?.getItem(SITE_SESSION_KEY) ?? 'null') as Stored | null;
    if (!s?.access_token || !s.refresh_token || !s.user?.id) return null;
    return { accessToken: s.access_token, refreshToken: s.refresh_token, expiresAt: s.expires_at ?? 0, userId: s.user.id, email: s.user.email ?? '' };
  } catch {
    return null;
  }
}

/** The stored session, as it is (it may need a refresh). Null when signed out, and always in the demo. */
export async function getSession(): Promise<Session | null> {
  // The demo is never linked to an account, also when the visitor is signed in on the website.
  if (isDemo) return null;
  if (web) return readWeb();
  try {
    const raw = await getSecret(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

async function saveSession(next: Session): Promise<void> {
  if (!web) return setSecret(SESSION_KEY, JSON.stringify(next));
  let before: Stored = {};
  try {
    before = (JSON.parse(globalThis.localStorage?.getItem(SITE_SESSION_KEY) ?? '{}') as Stored) ?? {};
  } catch {
    /* unreadable: written anew */
  }
  // What the website stored is kept only when it is the same account; a new account is written whole.
  const same = before.user?.id === next.userId;
  globalThis.localStorage?.setItem(
    SITE_SESSION_KEY,
    JSON.stringify({
      ...(same ? before : {}),
      access_token: next.accessToken,
      refresh_token: next.refreshToken,
      token_type: 'bearer',
      expires_at: next.expiresAt,
      expires_in: Math.max(0, next.expiresAt - Math.floor(Date.now() / 1000)),
      user: same ? before.user : { id: next.userId, email: next.email },
    }),
  );
  if (bound && next.userId !== bound) reopen();
}

async function dropSession(): Promise<void> {
  if (web) globalThis.localStorage?.removeItem(SITE_SESSION_KEY);
  else await deleteSecret(SESSION_KEY);
}

/** Browser: the account whose database is open. Null on a phone (one database, see `linkedAccount`). */
let bound: string | null = null;

/** Browser: the app opened `u-<userId>`. From now on every Cloud call checks that the session is still that account. */
export function bindAccount(userId: string): void {
  bound = userId;
}

/**
 * The browser's session changed to another account, or ended: stop working in this database. A
 * reload opens the new account's own database (or the sign-in page when there is no session).
 */
function reopen(): void {
  if (readWeb()) globalThis.location?.reload();
  else goToSignIn();
}

/** Browser: react when another tab (or the website) signs in as someone else or signs out. Returns the unsubscribe. */
export function watchAccount(): () => void {
  if (!web || !globalThis.addEventListener) return () => undefined;
  const check = (e: StorageEvent) => {
    if (e.key !== null && e.key !== SITE_SESSION_KEY) return;
    const now = readWeb();
    if (!now || (bound && now.userId !== bound)) reopen();
  };
  globalThis.addEventListener('storage', check as EventListener);
  return () => globalThis.removeEventListener?.('storage', check as EventListener);
}

/** Step 1 of sign-in: Supabase e-mails a 6-digit code (no password to remember or leak). */
export async function requestCode(email: string): Promise<void> {
  await auth('otp', { email: email.trim().toLowerCase(), create_user: true });
}

/**
 * Step 2: exchange the code for a session, stored in the Android Keystore, or in the browser where
 * the website keeps it. In the browser, signing in as another account opens that account's books.
 */
export async function verifyCode(email: string, code: string): Promise<Session> {
  const session = toSession(await auth<AuthResponse>('verify', { type: 'email', email: email.trim().toLowerCase(), token: code.trim() }));
  await saveSession(session);
  return session;
}

/** Ends the sign-in (here and on the server). Nothing local is touched: see `signOutHere` in lib/leave.ts. */
export async function signOut(): Promise<void> {
  const s = await getSession();
  if (s) await auth('logout', {}, s.accessToken).catch(() => undefined);
  await dropSession();
  await deleteSecret(LICENCE_KEY);
}

/** A new token for the session `s`. A refused refresh ends the sign-in. */
async function refreshSession(s: Session): Promise<Session> {
  try {
    const next = toSession(await auth<AuthResponse>('token?grant_type=refresh_token', { refresh_token: s.refreshToken }));
    await saveSession(next);
    return next;
  } catch (e) {
    // Another tab of this browser may have used the same refresh token a moment earlier: its new session is stored.
    const now = await getSession();
    if (now && now.userId === s.userId && now.refreshToken !== s.refreshToken && now.expiresAt - 60 > Date.now() / 1000) return now;
    if (e instanceof CloudError && e.status >= 400 && e.status < 500) {
      await dropSession();
      if (web) goToSignIn();
      throw new CloudError('session_expired', e.message, 401);
    }
    throw e;
  }
}

/** The stored session, checked: not the demo, signed in, and in the browser still the account whose database is open. */
async function checkedSession(): Promise<Session> {
  if (isDemo) throw demoRefusal();
  const s = await getSession();
  if (!s) throw new CloudError('not_signed_in', 'Sign in first', 401);
  if (web && bound && s.userId !== bound) {
    reopen();
    throw new CloudError('account_changed', 'Signed in as another account', 0);
  }
  return s;
}

/** The signed-in session with a valid token, refreshed when it is about to expire. Throws `not_signed_in` without a session. */
export async function currentSession(): Promise<Session> {
  const s = await checkedSession();
  return s.expiresAt - 60 > Date.now() / 1000 ? s : refreshSession(s);
}

export function cloudConfig(): CloudConfig {
  return {
    url: extra.supabaseUrl ?? '',
    anonKey: extra.supabaseAnonKey ?? '',
    accessToken: async () => (await currentSession()).accessToken,
    refresh: async () => (await refreshSession(await checkedSession())).accessToken,
  };
}

export interface Membership {
  property_id: string;
  role: 'owner' | 'manager' | 'staff';
  app_user_id: string | null;
  /** The guesthouse's name, once its data has reached the Cloud. */
  name: string | null;
}

async function restGet<T>(token: string, path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${extra.supabaseUrl}/rest/v1/${path}`, { headers: { apikey: extra.supabaseAnonKey ?? '', Authorization: `Bearer ${token}` } });
  } catch {
    throw new CloudError('network', 'No connection', 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* handled below */
  }
  if (!res.ok) throw cloudErrorFrom(res.status, (data ?? {}) as Record<string, unknown>);
  return data as T;
}

/** Properties the signed-in account belongs to, with their names (a second phone uses this to join). */
export async function fetchMemberships(): Promise<Membership[]> {
  const s = await currentSession();
  const rows = await restGet<Omit<Membership, 'name'>[]>(s.accessToken, `property_members?user_id=eq.${s.userId}&select=property_id,role,app_user_id`);
  if (rows.length === 0) return [];
  const names = await restGet<{ id: string; name: string }[]>(s.accessToken, `property?id=in.(${rows.map((r) => r.property_id).join(',')})&select=id,name`).catch(() => []);
  return rows.map((r) => ({ ...r, name: names.find((n) => n.id === r.property_id)?.name ?? null }));
}

// ------------------------------------------------------- linked account, deletion

const LINKED_KEY = 'cloud_account';
const DELETED_KEY = 'cloud_deleted_at';

/** The account this database's guesthouse is linked to in the Cloud, once known. */
export function linkedAccount(db: Db): { id: string; email: string } | null {
  try {
    return JSON.parse(db.getMeta(LINKED_KEY) ?? 'null') as { id: string; email: string } | null;
  } catch {
    return null;
  }
}

/** Remember the account the guesthouse is now linked to (after claiming or joining it). */
export function linkAccount(db: Db, s: Pick<Session, 'userId' | 'email'>): void {
  db.tx(() => {
    db.setMeta(LINKED_KEY, JSON.stringify({ id: s.userId, email: s.email }));
    db.setMeta(DELETED_KEY, '');
  });
}

/** When the owner deleted this guesthouse's Cloud data (empty: never). It goes online again only when the owner says so. */
export const cloudDeletedAt = (db: Db): string | null => db.getMeta(DELETED_KEY) || null;

/** The guesthouse's Cloud data is gone: stop syncing, forget the link, and remember it, so it is never uploaded again by itself. */
export function markCloudDeleted(db: Db, at: string): void {
  db.tx(() => {
    db.setMeta('sync_enabled', '0');
    db.setMeta(LINKED_KEY, '');
    db.setMeta(DELETED_KEY, at);
  });
  db.trackOutbox = false;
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
    const token = (await currentSession()).accessToken;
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
  /** Cloud has stopped: `received` changes from other devices came in, nothing was sent. */
  | { state: 'read_only'; received: number }
  | { state: 'offline' }
  /** Signed in as another account than the one the guesthouse is linked to: nothing was sent or received. */
  | { state: 'other_account'; email: string }
  | { state: 'error'; error: unknown };

let running: Promise<SyncOutcome> | null = null;

/**
 * One sync round. Pushes only while the licence allows Cloud writes; a lapsed subscription still
 * pulls, so the owner's data stays readable and exportable on every device. Never throws.
 * `result.applied` counts what changed here: this device's own rows coming back are not "received".
 */
export function runSync(ctx: Ctx): Promise<SyncOutcome> {
  if (running) return running;
  running = (async (): Promise<SyncOutcome> => {
    if (!cloudConfigured || isDemo || !isSyncEnabled(ctx.db)) return { state: 'off' };
    const session = await getSession();
    if (!session) return { state: 'off' };
    const linked = linkedAccount(ctx.db);
    if (linked && linked.id !== session.userId) return { state: 'other_account', email: linked.email };
    const transport = createSupabaseTransport(cloudConfig());
    try {
      const licence = await refreshLicence(ctx.propertyId);
      if (!licence.cloudWritesAllowed) {
        const { applied } = await pullNew(ctx, transport);
        return { state: 'read_only', received: applied };
      }
      const pushed = await pushPending(ctx, transport);
      const { pulled, applied } = await pullNew(ctx, transport);
      ctx.db.tx(() => ctx.db.setMeta('last_sync_at', new Date().toISOString()));
      // Set up before the link was remembered: the server just accepted this account.
      if (!linked) linkAccount(ctx.db, session);
      return { state: 'ok', result: { pushed, pulled, applied } };
    } catch (e) {
      if (e instanceof SubscriptionLapsedError) {
        try {
          const { applied } = await pullNew(ctx, transport);
          return { state: 'read_only', received: applied };
        } catch {
          return { state: 'offline' };
        }
      }
      if (e instanceof CloudError && (e.code === 'network' || e.code === 'timeout')) return { state: 'offline' };
      // The account that the guesthouse is linked to has no access any more (its Cloud data was
      // deleted, or the owner removed this login): stop trying. Connecting again asks the server
      // first, which refuses a deleted guesthouse until the owner says to upload it again.
      if (e instanceof CloudError && e.code === 'not_a_member') {
        ctx.db.tx(() => ctx.db.setMeta('sync_enabled', '0'));
        ctx.db.trackOutbox = false;
      }
      return { state: 'error', error: e };
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/**
 * The room's calendar link. A room added since the last sync is not on the server yet: then this
 * syncs first, by itself, and asks again.
 */
export async function roomCalendarLink(ctx: Ctx, roomId: string): Promise<string> {
  const ask = () => ensureCalendarLink(cloudConfig(), ctx.propertyId, roomId, siteUrl());
  try {
    return await ask();
  } catch (e) {
    if (!(e instanceof CloudError && e.code === 'room_not_found')) throw e;
  }
  const r = await runSync(ctx);
  if (r.state === 'error') throw r.error;
  if (r.state === 'offline') throw new CloudError('network', 'No connection', 0);
  try {
    return await ask();
  } catch (e) {
    if (e instanceof CloudError && e.code === 'room_not_found') throw new CloudError('room_not_synced', e.message, e.status);
    throw e;
  }
}
