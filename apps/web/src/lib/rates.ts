import 'server-only';

import { type CloudEnv, service } from './supabase-server';

/**
 * Daily exchange rates for every installation, fetched once here instead of typed per account.
 * A rate is LKR per one unit of the currency, times 1,000,000 (the app's `rateE6`).
 * Source: the open currency-api data set (daily, public domain), with its mirror and a second
 * provider as fallbacks. Every day is stored, so the app can value an entry dated in the past.
 */
export interface RateRow {
  date: string;
  currency: 'USD' | 'EUR';
  rateE6: number;
}

interface Day {
  date: string;
  usd: number;
  eur: number;
  source: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (date: string, n: number) => day(new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000));
/** Plausible range for LKR per dollar or euro; anything else is a broken feed, not a rate. */
const plausible = (lkr: number) => Number.isFinite(lkr) && lkr > 100 && lkr < 3000;

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(6000), cache: 'no-store', headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`rates ${res.status}`);
  return res.json();
}

/** Rates of one day ("latest" or YYYY-MM-DD). Null when no source has them. */
export async function fetchDay(which: string): Promise<Day | null> {
  const sources = [
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${which}/v1/currencies/usd.json`,
    `https://${which}.currency-api.pages.dev/v1/currencies/usd.json`,
  ];
  for (const url of sources) {
    try {
      const body = (await getJson(url)) as { date?: unknown; usd?: { lkr?: unknown; eur?: unknown } };
      const lkr = Number(body.usd?.lkr);
      const eurPerUsd = Number(body.usd?.eur);
      const date = typeof body.date === 'string' && DATE.test(body.date) ? body.date : which;
      if (!DATE.test(date) || !plausible(lkr) || !(eurPerUsd > 0.3 && eurPerUsd < 3)) continue;
      return { date, usd: Math.round(lkr * 1e6), eur: Math.round((lkr / eurPerUsd) * 1e6), source: 'currency-api' };
    } catch {
      /* try the next source */
    }
  }
  if (which !== 'latest') return null;
  try {
    const body = (await getJson('https://open.er-api.com/v6/latest/USD')) as { time_last_update_unix?: unknown; rates?: { LKR?: unknown; EUR?: unknown } };
    const lkr = Number(body.rates?.LKR);
    const eurPerUsd = Number(body.rates?.EUR);
    const at = Number(body.time_last_update_unix);
    if (plausible(lkr) && eurPerUsd > 0.3 && eurPerUsd < 3) {
      return { date: day(Number.isFinite(at) && at > 0 ? new Date(at * 1000) : new Date()), usd: Math.round(lkr * 1e6), eur: Math.round((lkr / eurPerUsd) * 1e6), source: 'open.er-api' };
    }
  } catch {
    /* no source answered */
  }
  return null;
}

const rowsOf = (d: Day): RateRow[] => [
  { date: d.date, currency: 'USD', rateE6: d.usd },
  { date: d.date, currency: 'EUR', rateE6: d.eur },
];

async function store(env: CloudEnv, days: Day[]): Promise<void> {
  if (days.length === 0) return;
  const now = new Date().toISOString();
  const rows = days.flatMap((d) => rowsOf(d).map((r) => ({ rate_date: r.date, currency: r.currency, rate_e6: r.rateE6, source: d.source, fetched_at: now })));
  await service(env, 'fx_daily?on_conflict=rate_date,currency', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
}

export async function readRates(env: CloudEnv, since: string): Promise<RateRow[]> {
  const rows = await service<Array<{ rate_date: string; currency: 'USD' | 'EUR'; rate_e6: number }>>(env, `fx_daily?select=rate_date,currency,rate_e6&rate_date=gte.${since}&order=rate_date.asc,currency.asc&limit=2000`);
  return (rows ?? []).map((r) => ({ date: r.rate_date, currency: r.currency, rateE6: Number(r.rate_e6) }));
}

/**
 * Makes sure the newest day is stored and fills holes in the last `backfillDays` days, at most
 * `maxDays` of them per call. Fetches nothing when everything is there, and nothing at all when
 * another call did the same in the last ten minutes, so calling it often is harmless.
 */
export async function collectRates(env: CloudEnv, backfillDays: number, maxDays: number): Promise<{ stored: number; missing: number }> {
  const today = day(new Date());
  const from = addDays(today, -Math.max(backfillDays, 1));
  const have = await service<Array<{ rate_date: string; fetched_at: string }>>(env, `fx_daily?select=rate_date,fetched_at&currency=eq.USD&rate_date=gte.${from}&order=rate_date.asc&limit=2000`);
  const known = new Set((have ?? []).map((r) => r.rate_date));
  const lastFetch = Math.max(0, ...(have ?? []).map((r) => Date.parse(r.fetched_at)));
  const wanted: string[] = [];
  for (let d = from; d < today; d = addDays(d, 1)) if (!known.has(d)) wanted.push(d);
  if (Date.now() - lastFetch < 10 * 60_000) return { stored: 0, missing: wanted.length };

  const days: Day[] = [];
  if (!known.has(today)) {
    const latest = await fetchDay('latest');
    if (latest && !known.has(latest.date)) days.push(latest);
  }
  // Newest holes first: those are the days a late entry is most likely to need.
  const batch = wanted.reverse().slice(0, Math.max(maxDays, 0));
  for (let i = 0; i < batch.length; i += 6) {
    const got = await Promise.all(batch.slice(i, i + 6).map((d) => fetchDay(d)));
    for (const g of got) if (g && !days.some((x) => x.date === g.date)) days.push(g);
  }
  await store(env, days);
  return { stored: days.length, missing: Math.max(0, wanted.length - batch.length) };
}

/** What the app asks for: every stored day from `since` on, after making sure today's rate is there. */
export async function ratesSince(env: CloudEnv | null, since: string): Promise<RateRow[]> {
  if (!env) {
    // No database behind the site: still hand out today's rate.
    const latest = await fetchDay('latest');
    return latest ? rowsOf(latest) : [];
  }
  try {
    await collectRates(env, 3, 3);
  } catch {
    /* the stored history is still worth returning */
  }
  return readRates(env, since);
}
