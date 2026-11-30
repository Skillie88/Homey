import {
  type Ctx,
  type IcalFeedRow,
  type ImportDraft,
  type PulledRow,
  type SiteDesign,
  type StoredPhoto,
  type SyncRow,
  type SyncTransport,
  calendarLink,
  isCalendarText,
  listIcalFeeds,
  markIcalFeedError,
  parseIcal,
  saveIcalBlocks,
} from '@homey/core';

/**
 * Client side of the Cloud plan. Plain fetch against the Supabase REST endpoint: no supabase-js,
 * which keeps the APK small and the surface easy to audit. No UI in this file.
 *
 * Server side: supabase/migrations/0002_cloud.sql … 0004_sync.sql. Protocol: docs/07-cloud.md.
 */

export interface CloudConfig {
  /** https://<project-ref>.supabase.co */
  url: string;
  anonKey: string;
  /** The signed-in user's access token (JWT), or a function that returns a fresh one. */
  accessToken: string | (() => string | Promise<string>);
  /** Request timeout; mobile data in Sri Lanka can be slow, so the default is generous. */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class CloudError extends Error {
  constructor(
    /** Server error name, e.g. 'not_a_member', 'subscription_lapsed', or 'network' / 'timeout'. */
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'CloudError';
  }
}

/**
 * The subscription is not active: the server refuses new data but still serves pulls and exports.
 * Nothing is lost: the outbox keeps the rows until the subscription is renewed.
 */
export class SubscriptionLapsedError extends CloudError {
  constructor(message = 'The Cloud subscription is not active') {
    super('subscription_lapsed', message, 402);
    this.name = 'SubscriptionLapsedError';
  }
}

/** `body` is sent as JSON; `bytes` as they are, with their own content type (Storage uploads). */
async function request<T>(
  cfg: CloudConfig,
  path: string,
  init: { method: 'GET' | 'POST' | 'DELETE'; body?: unknown; bytes?: { data: Uint8Array; type: string }; headers?: Record<string, string> },
): Promise<T> {
  const doFetch = cfg.fetch ?? fetch;
  const token = typeof cfg.accessToken === 'function' ? await cfg.accessToken() : cfg.accessToken;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 60_000);
  let res: Response;
  try {
    res = await doFetch(`${cfg.url.replace(/\/+$/, '')}${path}`, {
      method: init.method,
      headers: { apikey: cfg.anonKey, Authorization: `Bearer ${token}`, 'Content-Type': init.bytes?.type ?? 'application/json', Accept: 'application/json', ...init.headers },
      body: init.bytes ? (init.bytes.data as BodyInit) : init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    throw new CloudError(aborted ? 'timeout' : 'network', aborted ? 'The server did not answer in time' : 'No connection to the server', 0);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON: handled below */
  }
  if (!res.ok) {
    const body = (json ?? {}) as { message?: string; code?: string };
    const name = body.message ?? `http_${res.status}`;
    if (name === 'subscription_lapsed' || res.status === 402) throw new SubscriptionLapsedError();
    throw new CloudError(name, name, res.status);
  }
  return json as T;
}

/** Call a Postgres function exposed by PostgREST. */
export function rpc<T>(cfg: CloudConfig, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  return request<T>(cfg, `/rest/v1/rpc/${fn}`, { method: 'POST', body: args });
}

/** Sync transport for `syncOnce` from @homey/core, backed by sync_push / sync_pull. */
export function createSupabaseTransport(cfg: CloudConfig): SyncTransport {
  return {
    push: (propertyId: string, deviceId: string, rows: SyncRow[]) =>
      rpc<{ accepted: number; skipped: number }>(cfg, 'sync_push', { p_property_id: propertyId, p_device_id: deviceId, p_rows: rows }),
    pull: (propertyId: string, deviceId: string, since: number, limit: number) =>
      rpc<{ rows: PulledRow[]; cursor: number; more: boolean }>(cfg, 'sync_pull', {
        p_property_id: propertyId,
        p_device_id: deviceId,
        p_since: since,
        p_limit: limit,
      }),
  };
}

// --------------------------------------------------------------- account set-up

/** First owner login: bind this property to the signed-in account. */
export const claimProperty = (cfg: CloudConfig, propertyId: string) =>
  rpc<{ property_id: string; role: 'owner' | 'manager' | 'staff' }>(cfg, 'claim_property', { p_property_id: propertyId });

/**
 * Register this device and get its receipt series. Call before `joinProperty` on an additional
 * device (use the returned series), and once with the existing series on the first device.
 */
export const registerDevice = (cfg: CloudConfig, input: { propertyId: string; deviceId: string; deviceName: string; preferredSeries?: string }) =>
  rpc<{ device_id: string; series: string; created: boolean }>(cfg, 'register_device', {
    p_property_id: input.propertyId,
    p_device_id: input.deviceId,
    p_device_name: input.deviceName,
    p_preferred_series: input.preferredSeries ?? null,
  });

export const addMember = (cfg: CloudConfig, input: { propertyId: string; email: string; role: 'manager' | 'staff'; appUserId?: string }) =>
  rpc<{ user_id: string; role: string }>(cfg, 'add_member', {
    p_property_id: input.propertyId,
    p_email: input.email,
    p_role: input.role,
    p_app_user_id: input.appUserId ?? null,
  });

export interface Subscription {
  property_id: string;
  plan: string;
  status: string;
  current_period_end: string | null;
}

/** Subscription row of a property (null when it never subscribed). Used for the licence screen. */
export async function fetchSubscription(cfg: CloudConfig, propertyId: string): Promise<Subscription | null> {
  const rows = await request<Subscription[]>(cfg, `/rest/v1/subscriptions?property_id=eq.${encodeURIComponent(propertyId)}&select=property_id,plan,status,current_period_end`, { method: 'GET' });
  return rows[0] ?? null;
}

export const cloudInfo = (cfg: CloudConfig) => rpc<{ data_region: string }>(cfg, 'cloud_info');

// --------------------------------------------------------------- booking import

export interface ImportDraftRow {
  id: string;
  property_id: string;
  source: 'email' | 'screenshot' | 'whatsapp';
  raw_ref: string | null;
  /** What the server extracted: the validated draft plus warnings to show next to it. */
  extracted_json: { draft: ImportDraft; warnings: string[]; subject?: string | null };
  status: 'draft' | 'confirmed' | 'discarded';
  created_at: string;
}

/** The property's forwarding address (local part); the domain comes from app configuration. */
export const ensureInboundAddress = (cfg: CloudConfig, propertyId: string) => rpc<string>(cfg, 'ensure_inbound_address', { p_property_id: propertyId });

/** Drafts waiting for the owner's one-tap confirmation. Nothing here is a booking yet. */
export const fetchImportDrafts = (cfg: CloudConfig, propertyId: string) =>
  request<ImportDraftRow[]>(cfg, `/rest/v1/import_drafts?property_id=eq.${encodeURIComponent(propertyId)}&status=eq.draft&order=created_at.asc&select=*`, { method: 'GET' });

/**
 * Tell the server what the owner decided. On "confirmed" the app has already created the booking
 * locally with `createBooking`; it reaches the server through the normal sync.
 */
export const resolveImportDraft = (cfg: CloudConfig, id: string, status: 'confirmed' | 'discarded', bookingId?: string) =>
  rpc<null>(cfg, 'resolve_import_draft', { p_id: id, p_status: status, p_booking_id: bookingId ?? null });

// ------------------------------------------------------- portability and deletion

/** Everything the cloud holds for the property as one JSON document (works with a lapsed subscription). */
export const exportMyData = (cfg: CloudConfig, propertyId: string) => rpc<{ format: string; tables: Record<string, unknown[]> }>(cfg, 'export_my_data', { p_property_id: propertyId });

/**
 * Delete all cloud data of the property (owner only). Goes through the delete-my-data edge
 * function, which also removes the backup files from Storage. Local data on the phone is kept.
 */
export const deleteMyCloudData = (cfg: CloudConfig, propertyId: string) =>
  request<{ request_id: string; rows_deleted: number; files_deleted: number }>(cfg, '/functions/v1/delete-my-data', { method: 'POST', body: { property_id: propertyId } });

// ------------------------------------------------------------------ My website

/** A photo on the guesthouse's website: where it is in the bucket "site-photos", and its size in pixels. */
export interface SitePhoto {
  path: string;
  w: number;
  h: number;
}

/** A room on the website: its name, and its price per night only while prices are shown. */
export interface SiteRoom {
  name: string;
  rate_minor?: number;
  currency?: string;
}

/** What the owner fills in, and the rooms. The server checks every field (save_my_site, 0008_sites.sql, 0010_sites_free.sql and 0014_sites_premium.sql). */
export interface SiteContent {
  name: string;
  place: string;
  tagline: string;
  about: string;
  /** International form without "+" (see whatsappNumber in @homey/core), or empty. */
  whatsapp: string;
  phone: string;
  email: string;
  show_prices: boolean;
  photos: SitePhoto[];
  /** A Google Maps link, or empty. */
  map: string;
  /** Sent on every save from the rooms in the app, so the page shows them as they are on the phone. At most 30. */
  rooms: SiteRoom[];
}

export interface MySite {
  property_id: string;
  /** The address, given on the first publish and kept from then on; null before that. */
  slug: string | null;
  design: SiteDesign;
  published: boolean;
  content: Partial<SiteContent>;
  updated_at: string;
  /** False while the Cloud plan is not active (0014_sites_premium.sql): the page is not shown then, and comes back with the plan. */
  plan_active: boolean;
}

/**
 * The refusal of save_my_site when publishing without an active Cloud plan (0014_sites_premium.sql).
 * A plain sentence on purpose: the released app 0.1.2 shows the server's message as it is.
 */
export const SITE_NEEDS_CLOUD = 'Your own website is now part of the Cloud plan.';

/** True when the server refused because the Cloud plan is not active (also the older "subscription_lapsed"). */
export const siteNeedsCloud = (e: unknown) => e instanceof SubscriptionLapsedError || (e instanceof CloudError && e.code === SITE_NEEDS_CLOUD);

/** The same rule as private.subscription_allows_push on the server: a plan that is active, in its trial, or with a payment still being retried. */
export const planActive = (s: Subscription | null) => !!s && ['active', 'trialing', 'past_due'].includes(s.status);

/** The property's website, or null when none was saved yet. */
export const getMySite = (cfg: CloudConfig, propertyId: string) => rpc<MySite | null>(cfg, 'get_my_site', { p_property_id: propertyId });

/**
 * Save it; `publish` true puts it online and needs an active Cloud plan, false saves it without
 * putting it online (or takes it offline) and works without a plan. Needs a signed-in owner or manager.
 */
export const saveMySite = (cfg: CloudConfig, input: { propertyId: string; design: SiteDesign; content: SiteContent; publish: boolean; slugCandidates: string[] }) =>
  rpc<MySite>(cfg, 'save_my_site', {
    p_property_id: input.propertyId,
    p_design: input.design,
    p_content: input.content,
    p_publish: input.publish,
    p_slug_candidates: input.slugCandidates,
  });

/** Where anyone can see a photo of the website. */
export const sitePhotoUrl = (cfg: Pick<CloudConfig, 'url'>, path: string) => `${cfg.url.replace(/\/+$/, '')}/storage/v1/object/public/site-photos/${path}`;

/** Upload one JPEG to <property_id>/<name>.jpg. Needs an active Cloud plan (0014); the bucket refuses anything over 1.5 MB. */
export async function uploadSitePhoto(cfg: CloudConfig, path: string, jpeg: Uint8Array): Promise<void> {
  await request(cfg, `/storage/v1/object/site-photos/${path}`, {
    method: 'POST',
    bytes: { data: jpeg, type: 'image/jpeg' },
    headers: { 'x-upsert': 'false', 'cache-control': 'max-age=31536000' },
  });
}

/** Remove photos that are no longer on the website. */
export async function deleteSitePhotos(cfg: CloudConfig, paths: string[]): Promise<void> {
  if (paths.length > 0) await request(cfg, '/storage/v1/object/site-photos', { method: 'DELETE', body: { prefixes: paths } });
}

/** Every photo file in the guesthouse's folder, with when it was added (owner or manager, no plan needed: 0008_sites.sql). */
export async function listSitePhotos(cfg: CloudConfig, propertyId: string): Promise<StoredPhoto[]> {
  const rows = await request<Array<{ name: string; id: string | null; created_at?: string | null }> | null>(cfg, '/storage/v1/object/list/site-photos', {
    method: 'POST',
    body: { prefix: propertyId, limit: 100, offset: 0, sortBy: { column: 'name', order: 'asc' } },
  });
  // A folder lists itself as an entry without id; only the photos count.
  return (rows ?? []).filter((r) => r.id !== null && r.name.endsWith('.jpg')).map((r) => ({ path: `${propertyId}/${r.name}`, createdAt: r.created_at ?? null }));
}

// ------------------------------------------------------------------------ iCal

/**
 * The room's calendar link (iCal export) that the owner pastes into Booking.com, Airbnb and Agoda.
 * The server keeps one secret token per room (ensure_calendar_link, 0007_calendar_links.sql); the
 * website serves the feed at <siteUrl>/ical/<token>.ics from what this guesthouse has synced.
 */
export async function ensureCalendarLink(cfg: CloudConfig, propertyId: string, roomId: string, siteUrl: string): Promise<string> {
  const token = await rpc<string>(cfg, 'ensure_calendar_link', { p_property_id: propertyId, p_room_id: roomId });
  return `${siteUrl.replace(/\/+$/, '')}/ical/${token}.ics`;
}

/** At most this much calendar is read; a real feed of one room is a few kilobytes. */
const MAX_CALENDAR_BYTES = 2 * 1024 * 1024;

/**
 * Download a channel calendar. Only the platforms' own https links are read (`calendarLink`, the
 * same rule as the website's /api/ical), also after a redirect, and only a whole calendar is taken.
 */
export async function fetchIcal(url: string, opts: { timeoutMs?: number; fetch?: typeof fetch } = {}): Promise<string> {
  if (!/^https:\/\//i.test(url.trim())) throw new CloudError('invalid_url', 'The calendar link must start with https://', 0);
  const link = calendarLink(url);
  if (!link) throw new CloudError('calendar_host', 'Only calendar links from Booking.com, Airbnb and Agoda can be read', 0);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 30_000);
  try {
    // A page in a browser may not fetch the platforms' links itself: there the website fetches it (/api/ical).
    const inBrowser = !opts.fetch && typeof document !== 'undefined';
    const res = await (opts.fetch ?? fetch)(inBrowser ? `/api/ical?url=${encodeURIComponent(link.href)}` : link.href, { headers: { Accept: 'text/calendar, text/plain;q=0.8' }, signal: controller.signal });
    // The phone follows redirects by itself: what answered must still be the platform.
    if (!inBrowser && res.url && !calendarLink(res.url)) throw new CloudError('calendar_host', 'Only calendar links from Booking.com, Airbnb and Agoda can be read', 0);
    if (!res.ok) {
      const refused = inBrowser && res.status === 400;
      throw new CloudError(refused ? 'calendar_host' : `http_${res.status}`, refused ? 'Only calendar links from Booking.com, Airbnb and Agoda can be read' : `The calendar could not be loaded (${res.status})`, res.status);
    }
    if (Number(res.headers.get('content-length') ?? 0) > MAX_CALENDAR_BYTES) throw new CloudError('calendar_too_large', 'The calendar is too large', res.status);
    const text = await res.text();
    if (text.length > MAX_CALENDAR_BYTES) throw new CloudError('calendar_too_large', 'The calendar is too large', res.status);
    if (!isCalendarText(text)) throw new CloudError('not_a_calendar', 'This link is not a calendar', res.status);
    return text;
  } catch (e) {
    if (e instanceof CloudError) throw e;
    const aborted = e instanceof Error && e.name === 'AbortError';
    throw new CloudError(aborted ? 'timeout' : 'network', aborted ? 'The calendar did not answer in time' : 'No connection', 0);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Read one feed now and store what it holds. Throws when the calendar cannot be loaded, after
 * recording the error on the feed; the previous blocks are kept.
 */
export async function pollIcalFeed(ctx: Ctx, feed: IcalFeedRow, opts: { fetch?: typeof fetch } = {}): Promise<{ added: number; changed: number; removed: number }> {
  const tz = ctx.db.scalar<number>('SELECT tz_offset_min FROM property WHERE id = ?', [ctx.propertyId], 330);
  try {
    return saveIcalBlocks(ctx, feed.channel_id, feed.room_id, parseIcal(await fetchIcal(feed.url, opts), { tzOffsetMin: tz }));
  } catch (e) {
    markIcalFeedError(ctx, feed.id, e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/**
 * Poll every configured feed once (the app calls this hourly while online). A feed that fails keeps
 * its previous blocks and records the error; one bad link never stops the others.
 */
export async function pollIcalFeeds(ctx: Ctx, opts: { fetch?: typeof fetch } = {}): Promise<{ feeds: number; failed: number; added: number; changed: number; removed: number }> {
  const result = { feeds: 0, failed: 0, added: 0, changed: 0, removed: 0 };
  for (const feed of listIcalFeeds(ctx)) {
    result.feeds++;
    try {
      const stats = await pollIcalFeed(ctx, feed, opts);
      result.added += stats.added;
      result.changed += stats.changed;
      result.removed += stats.removed;
    } catch {
      result.failed++;
    }
  }
  return result;
}
