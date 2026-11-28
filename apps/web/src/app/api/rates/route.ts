import { NextResponse } from 'next/server';

import { ratesSince } from '@/lib/rates';
import { cloudEnv } from '@/lib/supabase-server';

/**
 * GET /api/rates?since=YYYY-MM-DD → { rates: [{ date, currency, rateE6 }] }
 * LKR per US dollar and per euro for every day from `since` (default: the last week). The app asks
 * once in a while and stores the days it does not have yet. Public, the same for everyone.
 */
export async function GET(request: Request) {
  const today = new Date();
  const floor = new Date(today.getTime() - 800 * 86_400_000).toISOString().slice(0, 10);
  const asked = new URL(request.url).searchParams.get('since') ?? '';
  let since = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : new Date(today.getTime() - 7 * 86_400_000).toISOString().slice(0, 10);
  if (since < floor) since = floor;
  try {
    const rates = await ratesSince(cloudEnv(), since);
    return NextResponse.json({ rates }, { headers: { 'Cache-Control': 'public, max-age=600, s-maxage=1800, stale-while-revalidate=86400', 'Access-Control-Allow-Origin': '*' } });
  } catch {
    // The app keeps the rates it has; an empty answer is better than an error it has to handle.
    return NextResponse.json({ rates: [] }, { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
  }
}
