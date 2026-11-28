import { type Ctx, type OnlineRate, addDays, importOnlineRates, lastOnlineRateDate } from '@homey/core';
import { Platform } from 'react-native';

import { extra } from '@/lib/cloudSession';

/** The website hands out one rate per day for everybody; in the browser demo that is the same site. */
function ratesUrl(since: string): string | null {
  // The browser build is served by the website itself, so it asks its own address.
  if (Platform.OS === 'web') return `/api/rates?since=${since}`;
  const site = (extra.siteUrl ?? '').replace(/\/$/, '');
  return site ? `${site}/api/rates?since=${since}` : null;
}

/** Rates since `since`, or null when the phone is offline or the site does not answer. */
export async function fetchOnlineRates(since: string): Promise<OnlineRate[] | null> {
  const url = ratesUrl(since);
  if (!url) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
    clearTimeout(timer);
    if (!res.ok) return null;
    const body = (await res.json()) as { rates?: unknown };
    if (!Array.isArray(body.rates)) return null;
    return (body.rates as OnlineRate[]).filter((r) => r && typeof r.date === 'string' && typeof r.currency === 'string' && typeof r.rateE6 === 'number');
  } catch {
    return null;
  }
}

/**
 * Brings the stored daily rates up to date: everything since the last fetched day, or the last
 * 400 days the first time, so entries dated in the past get the rate of their own day.
 * Never throws; offline simply means the rates stay as they are.
 */
export async function syncRates(ctx: Ctx): Promise<number> {
  const last = lastOnlineRateDate(ctx);
  const rates = await fetchOnlineRates(last ?? addDays(ctx.today(), -400));
  if (!rates || rates.length === 0) return 0;
  try {
    return importOnlineRates(ctx, rates);
  } catch {
    return 0;
  }
}
