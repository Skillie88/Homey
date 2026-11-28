import 'server-only';

import { unstable_cache } from 'next/cache';
import { headers } from 'next/headers';

import { DEFAULT_MARKET, type Market, marketForCountry } from '@/markets';

import { ratesSince } from './rates';
import { cloudEnv } from './supabase-server';

/**
 * The country a request comes from, as the hosting platform reports it with every request
 * (two letters, "LK"). Used to choose what the home page shows; it is not stored anywhere.
 */
export async function visitorCountry(): Promise<string | null> {
  const code = (await headers()).get('x-vercel-ip-country')?.toUpperCase() ?? '';
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

/**
 * The country whose offer the general pages show: the visitor's own when Homesty is offered
 * there, otherwise the first one. `abroad` says the visitor is somewhere else than that country.
 */
export async function visitorMarket(): Promise<{ market: Market; country: string | null; abroad: boolean }> {
  const country = await visitorCountry();
  const market = (country && marketForCountry(country)) || DEFAULT_MARKET;
  return { market, country, abroad: !!country && country !== market.code };
}

/** Countries that pay in euros; everywhere else abroad a price is also shown in US dollars. */
const EURO = new Set(['AT', 'BE', 'BG', 'CY', 'DE', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'SI', 'SK']);

/** The newest stored exchange rates (rupees per dollar and per euro), asked for a few times a day at most. */
const latestRates = unstable_cache(
  async (): Promise<Record<string, number>> => {
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
    const rows = await ratesSince(cloudEnv(), since);
    const latest: Record<string, number> = {};
    for (const row of rows) latest[row.currency] = row.rateE6 / 1_000_000;
    // Nothing to remember: fail, so that the next visitor asks again instead of getting "no rate" for hours.
    if (Object.keys(latest).length === 0) throw new Error('no exchange rates');
    return latest;
  },
  ['visitor-latest-rates'],
  { revalidate: 6 * 60 * 60 },
);

/**
 * An amount in the country's money, written in the visitor's own for comparison: "€1.65".
 * Only an indication (the plan is charged in the country's money), and only where a rate is
 * known; null otherwise.
 */
export async function approximately(market: Market, amount: number, country: string | null): Promise<string | null> {
  if (!country || market.currency !== 'LKR') return null;
  const currency = EURO.has(country) ? 'EUR' : 'USD';
  try {
    const rate = (await latestRates())[currency];
    if (!rate || rate <= 0) return null;
    return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount / rate);
  } catch {
    return null;
  }
}
