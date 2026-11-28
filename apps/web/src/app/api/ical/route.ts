import type { NextRequest } from 'next/server';

import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';

/**
 * GET /api/ical?url=<calendar link> → the calendar text.
 *
 * The app in the browser cannot read a platform's calendar link itself: the platforms do not allow
 * other websites' pages to fetch it. The phone app can; the browser version asks this route to do
 * it. To be of no use for anything else, it fetches only https links on the booking platforms' own
 * domains (and this site's own calendar links), only calendars, and only up to 2 MB.
 */
const HOSTS = [/(^|\.)booking\.com$/, /(^|\.)airbnb\.[a-z]{2,3}(\.[a-z]{2})?$/, /(^|\.)agoda\.com$/, /(^|\.)homesty\.app$/];
const MAX_BYTES = 2 * 1024 * 1024;

const allowed = (link: string): URL | null => {
  try {
    const url = new URL(link);
    return url.protocol === 'https:' && !url.username && !url.port && HOSTS.some((h) => h.test(url.hostname.toLowerCase())) ? url : null;
  } catch {
    return null;
  }
};

export async function GET(request: NextRequest) {
  const url = allowed(request.nextUrl.searchParams.get('url') ?? '');
  if (!url) return fail(400, 'calendar_host', 'Only calendar links from Booking.com, Airbnb and Agoda can be read here.');
  let upstream: Response;
  try {
    upstream = await fetch(url, { headers: { accept: 'text/calendar, text/plain;q=0.8' }, redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(25_000) });
  } catch {
    return fail(502, 'calendar_unreachable', 'The calendar did not answer.');
  }
  // A redirect may not lead away from the platforms.
  if (!allowed(upstream.url)) return fail(400, 'calendar_host');
  if (!upstream.ok) return fail(upstream.status === 404 ? 404 : 502, `http_${upstream.status}`, `The calendar could not be loaded (${upstream.status})`);
  if (Number(upstream.headers.get('content-length') ?? 0) > MAX_BYTES) return fail(413, 'calendar_too_large');
  const text = await upstream.text();
  if (text.length > MAX_BYTES) return fail(413, 'calendar_too_large');
  if (!/BEGIN:VCALENDAR/i.test(text)) return fail(422, 'not_a_calendar', 'This link is not a calendar');
  return new Response(text, { status: 200, headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
