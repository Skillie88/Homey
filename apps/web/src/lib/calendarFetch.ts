import { lookup } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

import { calendarLink, isCalendarText } from '@homey/core';

/**
 * Reads a platform calendar for the browser app (/api/ical), so that it can be used for nothing else:
 * only https links on the platforms' own domains (`calendarLink`), redirects followed by hand and
 * checked at every hop, never an address inside a private network (checked on the address the
 * connection is really made to, so a name that resolves differently the second time cannot slip
 * through), at most 2 MB read, a short time limit, and only text that is a whole calendar.
 */

export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 3;
export const TIMEOUT_MS = 15_000;

export type CalendarResult = { ok: true; text: string } | { ok: false; status: number; code: string };

/** One hop: the status, where a redirect points, and the body (only read for a 200). */
export interface Hop {
  status: number;
  location: string | null;
  body: AsyncIterable<Uint8Array>;
  /** Stop reading: the rest is not wanted. */
  close(): void;
}
export type Get = (url: URL, signal: AbortSignal) => Promise<Hop>;

/** Addresses no public website has: private networks, this machine, link-local (cloud metadata), and the like. */
const PRIVATE = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  PRIVATE.addSubnet(net, bits, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  // An IPv4 address written as IPv6 (::ffff:10.0.0.1) is judged as the IPv4 address it is.
  // Node's BlockList checks IPv4 rules against mapped IPv6 itself; the hex form (::ffff:a00:1) is refused.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPublicAddress(mapped[1]);
  if (/^::ffff:/i.test(address)) return false;
  return !PRIVATE.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | Array<{ address: string; family: number }>, family?: number) => void;

/** DNS for the connection itself: every address the name has must be public, or there is no connection. */
export function publicLookup(resolve: typeof lookup = lookup) {
  return (hostname: string, options: { all?: boolean }, callback: LookupCallback) => {
    resolve(hostname, { all: true, verbatim: true }, (err, addresses) => {
      if (err) return callback(err, '');
      const list = addresses as Array<{ address: string; family: number }>;
      if (list.length === 0 || list.some((a) => !isPublicAddress(a.address))) {
        const refused: NodeJS.ErrnoException = new Error(`refused address for ${hostname}`);
        refused.code = 'PRIVATE_ADDRESS';
        return callback(refused, '');
      }
      if (options.all) return callback(null, list);
      callback(null, list[0].address, list[0].family);
    });
  };
}

/** The real hop: Node's https with the checked DNS above, no redirect following of its own. */
export const httpsGet: Get = (url, signal) =>
  new Promise((resolve, reject) => {
    if (isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0) return reject(Object.assign(new Error('address literal'), { code: 'PRIVATE_ADDRESS' }));
    const req = request(
      url,
      { method: 'GET', headers: { accept: 'text/calendar, text/plain;q=0.8', 'user-agent': 'Homesty calendar reader' }, lookup: publicLookup() as never, signal },
      (res) => resolve({ status: res.statusCode ?? 0, location: typeof res.headers.location === 'string' ? res.headers.location : null, body: res, close: () => res.destroy() }),
    );
    req.on('error', reject);
    req.end();
  });

/** Fetch a calendar link, following at most MAX_REDIRECTS redirects that stay on the platforms. */
export async function fetchCalendar(link: string, get: Get = httpsGet, timeoutMs = TIMEOUT_MS): Promise<CalendarResult> {
  let url = calendarLink(link);
  if (!url) return { ok: false, status: 400, code: 'calendar_host' };
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    for (let hop = 0; ; hop++) {
      const res = await get(url, signal);
      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        res.close();
        if (!res.location || hop >= MAX_REDIRECTS) return { ok: false, status: 502, code: 'calendar_redirects' };
        let next: URL | null = null;
        try {
          next = calendarLink(new URL(res.location, url).href);
        } catch {
          next = null;
        }
        if (!next) return { ok: false, status: 400, code: 'calendar_host' };
        url = next;
        continue;
      }
      if (res.status !== 200) {
        res.close();
        return { ok: false, status: res.status === 404 ? 404 : 502, code: `http_${res.status}` };
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of res.body) {
        size += chunk.byteLength;
        if (size > MAX_BYTES) {
          res.close();
          return { ok: false, status: 413, code: 'calendar_too_large' };
        }
        chunks.push(chunk);
      }
      const bytes = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) {
        bytes.set(c, at);
        at += c.byteLength;
      }
      const text = new TextDecoder('utf-8').decode(bytes);
      return isCalendarText(text) ? { ok: true, text } : { ok: false, status: 422, code: 'not_a_calendar' };
    }
  } catch (e) {
    if (signal.aborted) return { ok: false, status: 504, code: 'calendar_timeout' };
    const code = (e as NodeJS.ErrnoException)?.code;
    return { ok: false, status: code === 'PRIVATE_ADDRESS' ? 400 : 502, code: code === 'PRIVATE_ADDRESS' ? 'calendar_host' : 'calendar_unreachable' };
  }
}
