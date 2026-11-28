import { type TakenRange, businessDate, calendarFeed } from '@homey/core';

import { cloudEnv, service } from '@/lib/supabase-server';

export const dynamic = 'force-dynamic';

/**
 * GET /ical/<token>.ics → the room's calendar link (iCal export) that the owner pastes into
 * Booking.com, Airbnb and Agoda. The platforms read it every few hours and block the nights listed.
 *
 * The token comes from ensure_calendar_link (supabase/migrations/0007_calendar_links.sql) and is the
 * only key: the link is public by design, like the platforms' own calendar links. What it lists, for
 * that one room, from what the guesthouse has synced to the Cloud:
 *   - bookings that are not cancelled or no-show and whose check-out is today or later;
 *   - nights blocked by another platform's calendar that no booking in the app explains yet.
 * Each one becomes "Not available" with its dates. No guest, price, channel or note ever leaves.
 * Unknown token, or no Supabase configured: 404.
 *
 * The link a platform gets ends in that platform's id (<token>-<channel id>.ics). What that
 * platform already knows is then left out: its own bookings recorded in the app, and nights its
 * own calendar closed. Read back, they would keep a night closed there after its guest cancelled,
 * until the owner cancels in the app as well.
 */
const FILE = /^([0-9a-f]{32,128})(?:-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?\.ics$/;

const notFound = () => new Response('Not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const match = FILE.exec((await params).file);
  const env = cloudEnv();
  if (!match || !env) return notFound();
  const token = match[1];
  const reader = match[2];

  try {
    const links = await service<Array<{ property_id: string; room_id: string }>>(env, `calendar_links?select=property_id,room_id&token=eq.${token}&limit=1`);
    const link = links?.[0];
    if (!link) return notFound();
    const p = encodeURIComponent(link.property_id);
    const r = encodeURIComponent(link.room_id);

    // "Today" in the guesthouse's own time zone (Sri Lanka by default).
    const property = await service<Array<{ tz_offset_min: number }>>(env, `property?select=tz_offset_min&id=eq.${p}&limit=1`);
    const today = businessDate(new Date().toISOString(), property?.[0]?.tz_offset_min ?? 330);

    const [bookings, blocks] = await Promise.all([
      service<Array<{ id: string; check_in: string; check_out: string }>>(
        env,
        `bookings?select=id,check_in,check_out&property_id=eq.${p}&room_id=eq.${r}&status=not.in.(cancelled,no_show)&check_out=gte.${today}${reader ? `&channel_id=neq.${reader}` : ''}&order=check_in&limit=5000`,
      ),
      service<Array<{ id: string; start_date: string; end_date: string }>>(
        env,
        `ical_blocks?select=id,start_date,end_date&property_id=eq.${p}&room_id=eq.${r}&archived=eq.0&matched_booking_id=is.null&end_date=gte.${today}${reader ? `&channel_id=neq.${reader}` : ''}&order=start_date&limit=5000`,
      ),
    ]);
    const ranges: TakenRange[] = [
      ...(bookings ?? []).map((b) => ({ id: b.id, start: b.check_in, end: b.check_out })),
      ...(blocks ?? []).map((b) => ({ id: b.id, start: b.start_date, end: b.end_date })),
    ];

    return new Response(calendarFeed(ranges, { name: 'Homesty', now: new Date().toISOString() }), {
      status: 200,
      headers: {
        'content-type': 'text/calendar; charset=utf-8',
        'content-disposition': 'inline; filename="homesty.ics"',
        'cache-control': 'public, max-age=300',
        'x-robots-tag': 'noindex',
      },
    });
  } catch {
    // The database did not answer: a short error, so the platform keeps what it had and tries again later.
    return new Response('Try again later\n', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '600' } });
  }
}
