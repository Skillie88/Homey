import { NextResponse } from 'next/server';

import { collectRates } from '@/lib/rates';
import { cloudEnv } from '@/lib/supabase-server';

export const maxDuration = 60;

/**
 * GET /api/cron/rates: run once a day by Vercel Cron (vercel.json). Stores today's rates and fills
 * holes in the last 120 days, 30 days per run. Calling it more often does no harm: it fetches only
 * what is missing, and nothing within ten minutes of the previous run.
 */
export async function GET() {
  const env = cloudEnv();
  if (!env) return NextResponse.json({ error: 'not_configured' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  try {
    return NextResponse.json(await collectRates(env, 120, 30), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'failed' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
