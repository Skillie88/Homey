import type { Lang } from '@/config';

/** What the page texts may say about a country, already in the language of the page. */
export interface MarketWords {
  /** Name of the country: "Sri Lanka". */
  country: string;
  /** Everyday word for the local money, plural: "rupees". */
  money: string;
  /** The foreign money guests commonly pay with: "dollars and euros". */
  foreign: string;
  /** The languages the app speaks in this country: "English, Sinhala and Tamil". */
  languages: string;
  /** Optional paragraphs that are true for this country only, shown under their own heading on the country page. */
  local?: { title: string; paragraphs: string[] };
}

/**
 * A country Homesty is offered in. Adding a country is adding one file like sri-lanka.ts and
 * listing it in index.ts; every page, the sitemap, the language links and llms.txt follow.
 */
export interface Market {
  /** Part of the address, the same in every language: /en/sri-lanka. Lower case, hyphens. */
  slug: string;
  /** ISO 3166-1 alpha-2, used to tell search engines which country a page is for (en-LK). */
  code: string;
  /** Languages the pages exist in for this country. English first: it is the fallback. */
  languages: readonly Lang[];
  /** ISO 4217 code of the local money. */
  currency: string;
  /** Price of the Cloud plan in the local money. */
  prices: { cloudMonthly: number; cloudYearly: number };
  /** Locale used to write amounts: "en-LK". */
  numberLocale: string;
  /** Booking platforms whose commission the app knows out of the box, most used first. */
  platforms: readonly string[];
  words: Partial<Record<Lang, MarketWords>>;
}
