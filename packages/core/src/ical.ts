import { type Ctx, DomainError, audit, stamp } from './db';
import { addDays, businessDate, isDate } from './dates';
import { stableId } from './ids';

/**
 * Channel calendars (iCal). Booking.com, Agoda and Airbnb publish one feed per listing with the
 * occupied dates and nothing else: no guest, no price. The app polls the feeds, shows the blocks on
 * the calendar, warns about double bookings and asks the owner to add details for blocks it does not
 * know ("unknown booking").
 */

export interface IcalBlock {
  uid: string;
  /** First occupied night, YYYY-MM-DD. */
  start: string;
  /** Departure date (exclusive), YYYY-MM-DD. */
  end: string;
  summary: string | null;
}

/** RFC 5545 line unfolding: a line starting with a space or tab continues the previous one. */
function unfold(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r\n|\n|\r/)) {
    if ((raw.startsWith(' ') || raw.startsWith('\t')) && out.length > 0) out[out.length - 1] += raw.slice(1);
    else out.push(raw);
  }
  return out;
}

const unescapeText = (v: string) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

/** DATE (20261201) or DATE-TIME (20261201T140000Z / floating / with TZID) → business date. */
function toDate(value: string, tzOffsetMin: number): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!isDate(date)) return null;
  // Only UTC timestamps need shifting; floating and TZID times are already local wall-clock time.
  if (m[4] && m[7]) return businessDate(`${date}T${m[4]}:${m[5]}:${m[6]}Z`, tzOffsetMin);
  return date;
}

/** Parse a feed into occupied date ranges. Cancelled and malformed events are skipped, not fatal. */
export function parseIcal(text: string, opts: { tzOffsetMin?: number } = {}): IcalBlock[] {
  const tz = opts.tzOffsetMin ?? 330;
  const blocks: IcalBlock[] = [];
  let ev: Record<string, string> | null = null;
  for (const line of unfold(text)) {
    const upper = line.trim().toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      ev = {};
      continue;
    }
    if (upper === 'END:VEVENT') {
      if (ev && ev.STATUS?.toUpperCase() !== 'CANCELLED') {
        const start = ev.DTSTART ? toDate(ev.DTSTART, tz) : null;
        let end = ev.DTEND ? toDate(ev.DTEND, tz) : null;
        if (start) {
          if (!end || end <= start) end = addDays(start, 1);
          const summary = ev.SUMMARY ? unescapeText(ev.SUMMARY) : null;
          blocks.push({ uid: ev.UID?.trim() || `${start}/${end}/${summary ?? ''}`, start, end, summary: summary || null });
        }
      }
      ev = null;
      continue;
    }
    if (!ev) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    // "DTSTART;VALUE=DATE:20261201" → name DTSTART (parameters dropped).
    const name = line.slice(0, colon).split(';')[0].trim().toUpperCase();
    if (!(name in ev)) ev[name] = line.slice(colon + 1);
  }
  return blocks.sort((a, b) => a.start.localeCompare(b.start) || a.uid.localeCompare(b.uid));
}

// ------------------------------------------------------------- what a block is

/**
 * What a platform calendar says about some nights. A platform feed has dates and a SUMMARY only:
 *  - `stay`: a guest's reservation ("Reserved" from Airbnb; "Booked", "Reservation" and the like).
 *  - `closed`: nights the owner or the platform closed, no guest ("Airbnb (Not available)",
 *    "Blocked", "Not available").
 *  - `unclear`: the feed does not tell. Booking.com writes "CLOSED - Not available" for every taken
 *    night, a reservation as well as a night the owner closed, so its nights are always unclear;
 *    so is an event without a summary or with words we do not know.
 * Only a `stay` may become a booking without asking: an unclear or closed night never turns into
 * income by itself. All three block the room alike.
 */
export type BlockKind = 'stay' | 'closed' | 'unclear';

/** A stay longer than this is never added without asking the owner (a long "stay" is usually a closed period). */
export const LONG_STAY_NIGHTS = 28;

const STAY_WORDS = /\b(reserved|reservation|booked|booking|confirmed)\b|\bHM[A-Z0-9]{8}\b/i;
const CLOSED_WORDS = /\b(not available|unavailable|blocked|closed)\b/i;

export function blockKind(summary: string | null, channelKey?: string | null): BlockKind {
  // The platform's own name is no word about the nights ("Booking.com" is not "booking").
  const text = (summary ?? '').replace(/booking\.com/gi, ' ').trim();
  if (!text) return 'unclear';
  const stay = STAY_WORDS.test(text);
  const closed = CLOSED_WORDS.test(text);
  // Booking.com: the same words for a reservation and for a closed night.
  if (channelKey === 'booking_com' && !stay) return 'unclear';
  if (stay && !closed) return 'stay';
  if (closed && !stay) return 'closed';
  return 'unclear';
}

// ------------------------------------------------------------------- links

/**
 * Airbnb's own country sites (the host's calendar link can carry any of them). Listed one by one:
 * `airbnb.` followed by any ending would let a look-alike domain in.
 */
export const AIRBNB_DOMAINS = [
  'airbnb.com', 'airbnb.ae', 'airbnb.am', 'airbnb.at', 'airbnb.az', 'airbnb.ba', 'airbnb.be', 'airbnb.ca', 'airbnb.cat', 'airbnb.ch',
  'airbnb.cl', 'airbnb.co.cr', 'airbnb.co.id', 'airbnb.co.il', 'airbnb.co.in', 'airbnb.co.kr', 'airbnb.co.nz', 'airbnb.co.uk', 'airbnb.co.ve',
  'airbnb.co.za', 'airbnb.com.ar', 'airbnb.com.au', 'airbnb.com.bo', 'airbnb.com.br', 'airbnb.com.bz', 'airbnb.com.co', 'airbnb.com.ec',
  'airbnb.com.gt', 'airbnb.com.hk', 'airbnb.com.hn', 'airbnb.com.mt', 'airbnb.com.my', 'airbnb.com.ni', 'airbnb.com.pa', 'airbnb.com.pe',
  'airbnb.com.ph', 'airbnb.com.py', 'airbnb.com.sg', 'airbnb.com.sv', 'airbnb.com.tr', 'airbnb.com.tw', 'airbnb.cz', 'airbnb.de', 'airbnb.dk',
  'airbnb.es', 'airbnb.fi', 'airbnb.fr', 'airbnb.gr', 'airbnb.gy', 'airbnb.hu', 'airbnb.ie', 'airbnb.is', 'airbnb.it', 'airbnb.jp', 'airbnb.lt',
  'airbnb.lu', 'airbnb.lv', 'airbnb.me', 'airbnb.mx', 'airbnb.nl', 'airbnb.no', 'airbnb.pl', 'airbnb.pt', 'airbnb.ru', 'airbnb.se',
];

/** The only places a platform calendar is read from: the platforms themselves and this site's own calendar links. */
export const CALENDAR_DOMAINS = ['booking.com', 'agoda.com', ...AIRBNB_DOMAINS, 'homesty.app'];

/** True for one of `CALENDAR_DOMAINS` or a subdomain of one (admin.booking.com, www.airbnb.de). */
export function isCalendarHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return CALENDAR_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

/**
 * A link the app may read a calendar from: https, the platform's own host, no user name, no other
 * port. Anything else is null, so a pasted link can never make the app (or the website's proxy)
 * fetch an address of its own choosing.
 */
export function calendarLink(link: string): URL | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return null;
  return isCalendarHost(url.hostname) ? url : null;
}

/** The answer is a whole calendar (VCALENDAR from the first line to the last), not a login page or half a file. */
export function isCalendarText(text: string): boolean {
  const body = text.replace(/^﻿/, '').trim();
  return /^BEGIN:VCALENDAR\b/i.test(body) && /\bEND:VCALENDAR$/i.test(body);
}

// ------------------------------------------------------------------ export

/** One taken range of a room for the outgoing feed. Dates only: nothing about the guest. */
export interface TakenRange {
  /** Stable id (booking or block id), so a platform sees the same event on every read. */
  id: string;
  /** First taken night, YYYY-MM-DD. */
  start: string;
  /** Departure date (exclusive), YYYY-MM-DD. */
  end: string;
}

const enc = new TextEncoder();

/** RFC 5545 §3.1: lines longer than 75 octets continue on the next line after one space. Never splits a UTF-8 character. */
function fold(line: string): string {
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    // The first line holds 75 octets; continuation lines 74 plus the leading space.
    if (size + n > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const escapeText = (v: string) => v.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\n|\r/g, '\\n');
const icalDate = (d: string) => d.replace(/-/g, '');

/**
 * The room's outgoing calendar (iCal export) that Booking.com, Airbnb and Agoda read to block the
 * nights already taken. One all-day event per range with an exclusive end date, as the platforms
 * expect; every event says only "Not available". Invalid or empty ranges are left out, a repeated
 * id is written once, and an empty list gives a valid calendar without events.
 */
export function calendarFeed(ranges: TakenRange[], opts: { name: string; now: string }): string {
  const stamp = `${opts.now.slice(0, 19).replace(/[-:]/g, '')}Z`;
  const byId = new Map<string, TakenRange>();
  for (const r of ranges) if (isDate(r.start) && isDate(r.end) && r.end > r.start && !byId.has(r.id)) byId.set(r.id, r);
  const events = [...byId.values()].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.id.localeCompare(b.id));
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Homesty//Calendar link//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(opts.name)}`,
  ];
  for (const r of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${escapeText(r.id)}@homesty`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icalDate(r.start)}`,
      `DTEND;VALUE=DATE:${icalDate(r.end)}`,
      'SUMMARY:Not available',
      'TRANSP:OPAQUE',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

export interface BookingSpan {
  id: string;
  room_id: string;
  check_in: string;
  check_out: string;
  status: string;
}

export interface BlockMatch {
  /** Block has a booking in this room with exactly the same dates. */
  matched: Array<{ block: IcalBlock; bookingId: string }>;
  /** Nobody is booked in this room on these dates: "unknown booking, add details". */
  unknown: IcalBlock[];
  /** A booking overlaps the block but the dates differ: possible double booking or changed dates. */
  conflicts: Array<{ block: IcalBlock; bookingId: string }>;
}

/** Compare one room's channel blocks with the bookings in the app. Cancelled / no-show bookings do not count. */
export function matchBlocks(blocks: IcalBlock[], bookings: BookingSpan[], roomId: string): BlockMatch {
  const live = bookings.filter((b) => b.room_id === roomId && b.status !== 'cancelled' && b.status !== 'no_show');
  const result: BlockMatch = { matched: [], unknown: [], conflicts: [] };
  for (const block of blocks) {
    const exact = live.find((b) => b.check_in === block.start && b.check_out === block.end);
    if (exact) {
      result.matched.push({ block, bookingId: exact.id });
      continue;
    }
    const overlapping = live.filter((b) => b.check_in < block.end && b.check_out > block.start);
    if (overlapping.length === 0) result.unknown.push(block);
    else for (const b of overlapping) result.conflicts.push({ block, bookingId: b.id });
  }
  return result;
}

// ------------------------------------------------------------- persistence

export interface IcalFeedRow {
  id: string;
  channel_id: string;
  room_id: string;
  url: string;
  last_fetched_at: string | null;
  last_error: string | null;
  archived: number;
}

export interface IcalBlockRow {
  id: string;
  channel_id: string;
  room_id: string;
  uid: string;
  start_date: string;
  end_date: string;
  summary: string | null;
  matched_booking_id: string | null;
  archived: number;
}

/** One feed per channel × room. Setting the URL again replaces it; an empty URL removes the feed and the nights it showed. */
export function setIcalFeed(ctx: Ctx, input: { channelId: string; roomId: string; url: string }): string {
  const url = input.url.trim();
  if (url && !/^https:\/\//i.test(url)) throw new DomainError('invalid_url', 'The calendar link must start with https://');
  if (url && !calendarLink(url)) throw new DomainError('calendar_host', 'Only calendar links from Booking.com, Airbnb and Agoda can be used');
  const id = stableId(ctx.propertyId, 'ical-feed', input.channelId, input.roomId);
  ctx.db.tx(() => {
    const existing = ctx.db.get('SELECT id FROM ical_feeds WHERE id = ?', [id]);
    if (existing) ctx.db.update('ical_feeds', id, { url, archived: url ? 0 : 1, last_error: null, ...stamp(ctx) });
    else if (url) {
      ctx.db.insert('ical_feeds', { id, property_id: ctx.propertyId, channel_id: input.channelId, room_id: input.roomId, url, last_fetched_at: null, last_error: null, archived: 0, ...stamp(ctx) });
    }
    // No link any more: the nights that calendar showed no longer block the room (nor the other platforms through our link).
    if (existing && !url) {
      const live = ctx.db.all<{ id: string }>('SELECT id FROM ical_blocks WHERE property_id = ? AND channel_id = ? AND room_id = ? AND archived = 0', [ctx.propertyId, input.channelId, input.roomId]);
      for (const b of live) ctx.db.update('ical_blocks', b.id, { archived: 1, ...stamp(ctx) });
    }
    audit(ctx, 'set_ical_feed', 'ical_feed', id, { channelId: input.channelId, roomId: input.roomId, hasUrl: !!url });
  });
  return id;
}

export function listIcalFeeds(ctx: Ctx): IcalFeedRow[] {
  return ctx.db.all<IcalFeedRow>('SELECT * FROM ical_feeds WHERE property_id = ? AND archived = 0 ORDER BY room_id, channel_id', [ctx.propertyId]);
}

/** Record a failed poll so the settings screen can show it; the previous blocks are kept. */
export function markIcalFeedError(ctx: Ctx, feedId: string, message: string): void {
  ctx.db.tx(() => ctx.db.update('ical_feeds', feedId, { last_error: message.slice(0, 300), last_fetched_at: ctx.now(), ...stamp(ctx) }));
}

/**
 * `last_error` of a feed whose calendar came back without any coming nights while it had some
 * before: `empty_since:<ISO time of the first such read>`. Until that is EMPTY_FEED_HOURS old the
 * nights it showed are kept as they were.
 */
export const EMPTY_FEED_MARK = 'empty_since:';
export const EMPTY_FEED_HOURS = 24;

/**
 * Store the result of one poll. Ids are stable per (channel, uid), so two devices polling the same
 * feed write the same rows. Blocks that left the feed are archived, never deleted (sync-safe).
 * A calendar that suddenly holds no coming nights at all is more likely a fault on the platform
 * than every guest cancelling at once: its blocks stay until it has been empty for
 * EMPTY_FEED_HOURS (`held`), so no booking is reported as gone by mistake.
 */
export function saveIcalBlocks(ctx: Ctx, channelId: string, roomId: string, blocks: IcalBlock[]): { added: number; changed: number; removed: number; held?: boolean } {
  return ctx.db.tx(() => {
    const today = ctx.today();
    const feedId = stableId(ctx.propertyId, 'ical-feed', channelId, roomId);
    const feed = ctx.db.get<{ last_error: string | null }>('SELECT last_error FROM ical_feeds WHERE id = ?', [feedId]);
    const hadComing = ctx.db.scalar<number>(
      'SELECT COUNT(*) FROM ical_blocks WHERE property_id = ? AND channel_id = ? AND room_id = ? AND archived = 0 AND end_date > ?',
      [ctx.propertyId, channelId, roomId, today],
      0,
    );
    if (hadComing > 0 && !blocks.some((b) => b.end > today)) {
      const since = feed?.last_error?.startsWith(EMPTY_FEED_MARK) ? feed.last_error.slice(EMPTY_FEED_MARK.length) : null;
      const hours = since ? (Date.parse(ctx.now()) - Date.parse(since)) / 3_600_000 : 0;
      if (!(hours >= EMPTY_FEED_HOURS)) {
        if (feed) ctx.db.update('ical_feeds', feedId, { last_error: `${EMPTY_FEED_MARK}${since ?? ctx.now()}`, last_fetched_at: ctx.now(), ...stamp(ctx) });
        return { added: 0, changed: 0, removed: 0, held: true };
      }
    }
    const bookings = ctx.db.all<BookingSpan>('SELECT id, room_id, check_in, check_out, status FROM bookings WHERE property_id = ? AND room_id = ?', [ctx.propertyId, roomId]);
    const match = matchBlocks(blocks, bookings, roomId);
    const matchedBy = new Map(match.matched.map((m) => [m.block.uid, m.bookingId]));
    const existing = new Map(
      ctx.db
        .all<IcalBlockRow>('SELECT * FROM ical_blocks WHERE property_id = ? AND channel_id = ? AND room_id = ?', [ctx.propertyId, channelId, roomId])
        .map((r) => [r.id, r]),
    );
    const stats = { added: 0, changed: 0, removed: 0 };
    const seen = new Set<string>();
    for (const b of blocks) {
      const id = stableId(ctx.propertyId, 'ical', channelId, b.uid);
      if (seen.has(id)) continue;
      seen.add(id);
      const row = { start_date: b.start, end_date: b.end, summary: b.summary, matched_booking_id: matchedBy.get(b.uid) ?? null, archived: 0 };
      const old = existing.get(id);
      if (!old) {
        ctx.db.insert('ical_blocks', { id, property_id: ctx.propertyId, channel_id: channelId, room_id: roomId, uid: b.uid, ...row, ...stamp(ctx) });
        stats.added++;
      } else if (old.start_date !== row.start_date || old.end_date !== row.end_date || old.summary !== row.summary || old.matched_booking_id !== row.matched_booking_id || old.archived !== 0) {
        ctx.db.update('ical_blocks', id, { ...row, ...stamp(ctx) });
        stats.changed++;
      }
    }
    for (const [id, old] of existing) {
      if (!seen.has(id) && old.archived === 0) {
        ctx.db.update('ical_blocks', id, { archived: 1, ...stamp(ctx) });
        stats.removed++;
      }
    }
    if (feed) ctx.db.update('ical_feeds', feedId, { last_fetched_at: ctx.now(), last_error: null, ...stamp(ctx) });
    return stats;
  });
}

/** A booking from a platform that this platform's calendar no longer shows: cancelled there, or moved. */
export interface GoneStay {
  bookingId: string;
  guestName: string;
  roomName: string;
  channelName: string;
  checkIn: string;
  checkOut: string;
}

/**
 * Bookings of a platform whose nights were in that platform's calendar (a block matched them) and
 * are not any more, while the booking is still to come here. Only a booking of that same platform
 * counts: a direct booking that the platform merely shows as taken is not its to cancel. Listed
 * until the owner cancels the booking or keeps it (`keepGoneStay`); never cancelled by itself.
 */
export function listGoneStays(ctx: Ctx): GoneStay[] {
  return ctx.db.all<GoneStay>(
    `SELECT DISTINCT k.id AS bookingId, g.name AS guestName, r.name AS roomName, c.name AS channelName, k.check_in AS checkIn, k.check_out AS checkOut
       FROM ical_blocks b
       JOIN bookings k ON k.id = b.matched_booking_id AND k.property_id = b.property_id
       JOIN channels c ON c.id = b.channel_id
       JOIN rooms r ON r.id = k.room_id
       LEFT JOIN guests g ON g.id = k.guest_id
      WHERE b.property_id = ? AND b.archived = 1 AND k.status = 'confirmed' AND k.channel_id = b.channel_id AND k.check_out > ?
        AND EXISTS (SELECT 1 FROM ical_feeds f WHERE f.property_id = b.property_id AND f.channel_id = b.channel_id AND f.room_id = b.room_id AND f.archived = 0)
        AND NOT EXISTS (SELECT 1 FROM ical_blocks x WHERE x.property_id = b.property_id AND x.archived = 0 AND x.matched_booking_id = k.id)
      ORDER BY k.check_in`,
    [ctx.propertyId, ctx.today()],
  );
}

/** The owner keeps the booking although the platform's calendar no longer shows it: it is not listed again. */
export function keepGoneStay(ctx: Ctx, bookingId: string): void {
  ctx.db.tx(() => {
    const rows = ctx.db.all<{ id: string }>('SELECT id FROM ical_blocks WHERE property_id = ? AND archived = 1 AND matched_booking_id = ?', [ctx.propertyId, bookingId]);
    for (const r of rows) ctx.db.update('ical_blocks', r.id, { matched_booking_id: null, ...stamp(ctx) });
    audit(ctx, 'keep_gone_stay', 'booking', bookingId, { blocks: rows.length });
  });
}

/**
 * A booking was made for this room with exactly these dates: the calendar blocks that said the same
 * are explained now, not only after the next hourly read (the same rule as `matchBlocks`).
 */
export function explainIcalBlocks(ctx: Ctx, booking: { id: string; roomId: string; checkIn: string; checkOut: string }): number {
  return ctx.db.tx(() => {
    const rows = ctx.db.all<{ id: string }>(
      'SELECT id FROM ical_blocks WHERE property_id = ? AND room_id = ? AND start_date = ? AND end_date = ? AND archived = 0 AND matched_booking_id IS NULL',
      [ctx.propertyId, booking.roomId, booking.checkIn, booking.checkOut],
    );
    for (const r of rows) ctx.db.update('ical_blocks', r.id, { matched_booking_id: booking.id, ...stamp(ctx) });
    return rows.length;
  });
}

export interface IcalBlockView extends IcalBlockRow {
  channel_name: string;
  /** booking_com, airbnb, agoda, or the key of another platform. */
  channel_key: string;
  room_name: string;
  /** What the platform says these nights are (`blockKind`). */
  kind: BlockKind;
}

/** Live blocks overlapping a date range, for the calendar. `unknownOnly` = blocks with no booking behind them. */
export function listIcalBlocks(ctx: Ctx, opts: { from?: string; to?: string; unknownOnly?: boolean } = {}): IcalBlockView[] {
  const where = ['b.property_id = ?', 'b.archived = 0'];
  const params: string[] = [ctx.propertyId];
  if (opts.from) (where.push('b.end_date > ?'), params.push(opts.from));
  if (opts.to) (where.push('b.start_date <= ?'), params.push(opts.to));
  if (opts.unknownOnly) where.push('b.matched_booking_id IS NULL');
  return ctx.db
    .all<Omit<IcalBlockView, 'kind'>>(
      `SELECT b.*, c.name AS channel_name, c.key AS channel_key, r.name AS room_name
         FROM ical_blocks b JOIN channels c ON c.id = b.channel_id JOIN rooms r ON r.id = b.room_id
        WHERE ${where.join(' AND ')} ORDER BY b.start_date, r.sort`,
      params,
    )
    .map((b) => ({ ...b, kind: blockKind(b.summary, b.channel_key) }));
}
