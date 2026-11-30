import type { NextRequest } from 'next/server';

import { fetchCalendar } from '@/lib/calendarFetch';
import { fail } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MESSAGES: Record<string, string> = {
  calendar_host: 'Only calendar links from Booking.com, Airbnb and Agoda can be read here.',
  calendar_redirects: 'The calendar link leads nowhere.',
  calendar_too_large: 'The calendar is too large.',
  calendar_timeout: 'The calendar did not answer.',
  calendar_unreachable: 'The calendar did not answer.',
  not_a_calendar: 'This link is not a calendar',
};

/**
 * GET /api/ical?url=<calendar link> → the calendar text.
 *
 * The app in the browser cannot read a platform's calendar link itself: the platforms do not allow
 * other websites' pages to fetch it. The phone app can; the browser version asks this route to do
 * it. To be of no use for anything else it reads only the platforms' own https links, checks every
 * redirect and the address it connects to, and answers only with a whole calendar of at most 2 MB
 * (`fetchCalendar`, lib/calendarFetch.ts).
 */
export async function GET(request: NextRequest) {
  const result = await fetchCalendar(request.nextUrl.searchParams.get('url') ?? '');
  if (!result.ok) return fail(result.status, result.code, MESSAGES[result.code] ?? `The calendar could not be loaded (${result.code.replace('http_', '')})`);
  return new Response(result.text, { status: 200, headers: { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
