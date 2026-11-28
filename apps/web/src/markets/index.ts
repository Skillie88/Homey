import type { Lang } from '@/config';

import { sriLanka } from './sri-lanka';
import type { Market, MarketWords } from './types';

export type { Market, MarketWords } from './types';

/** Every country Homesty is offered in. The first one is the country the general home page speaks about. */
export const MARKETS: readonly Market[] = [sriLanka];
export const DEFAULT_MARKET = MARKETS[0];

for (const market of MARKETS) {
  if (!/^[a-z]+(-[a-z]+)*$/.test(market.slug)) throw new Error(`market ${market.slug}: the slug must be lower-case words with hyphens`);
  if (market.languages[0] !== 'en') throw new Error(`market ${market.slug}: English comes first`);
  for (const lang of market.languages) if (!market.words[lang]) throw new Error(`market ${market.slug}: no words for ${lang}`);
}

export function marketBySlug(slug: string): Market | null {
  return MARKETS.find((m) => m.slug === slug) ?? null;
}

/** The country with this two-letter code, when Homesty is offered there. */
export function marketForCountry(code: string): Market | null {
  return MARKETS.find((m) => m.code === code.toUpperCase()) ?? null;
}

/** The markets that have pages in this language. */
export function marketsIn(lang: Lang): Market[] {
  return MARKETS.filter((m) => m.languages.includes(lang));
}

export function wordsOf(market: Market, lang: Lang): MarketWords {
  const words = market.words[lang];
  if (!words) throw new Error(`market ${market.slug} has no pages in ${lang}`);
  return words;
}

/** An amount in the country's money, written the way the home page writes it: "LKR 6,000". */
export function amount(market: Market, n: number): string {
  return `${market.currency} ${n.toLocaleString(market.numberLocale)}`;
}

/** What search engines call the page's audience: language plus country, "si-LK". */
export function hreflang(market: Market, lang: Lang): string {
  return `${lang}-${market.code}`;
}
