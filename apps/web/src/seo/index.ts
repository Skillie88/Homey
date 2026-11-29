import { type Lang, SITE_URL } from '@/config';
import { MARKETS, type Market, amount, hreflang, wordsOf } from '@/markets';

import { en } from './en';
import { si } from './si';
import { ta } from './ta';
import { type Facts, type PageId, type SeoPage, type SeoTexts, TOPICS, TOPIC_SLUG, type Topic } from './types';

export * from './types';

/** One set of texts per language of the site. A new language is one more file like en.ts. */
const TEXTS: Record<Lang, SeoTexts> = { en, si, ta };

/** The day the texts were last checked against the app. Shown on the pages and told to search engines. */
export const SEO_UPDATED = '2026-11-29';

export function seoTexts(lang: Lang): SeoTexts {
  return TEXTS[lang];
}

/** The country's facts in the language of the page, ready to be put into the texts. */
export function factsOf(market: Market, lang: Lang): Facts {
  return {
    ...wordsOf(market, lang),
    monthly: amount(market, market.prices.cloudMonthly),
    yearly: amount(market, market.prices.cloudYearly),
    platforms: TEXTS[lang].ui.list(market.platforms),
    currency: market.currency,
  };
}

export function seoPage(market: Market, lang: Lang, page: PageId): SeoPage {
  return TEXTS[lang].pages[page](factsOf(market, lang));
}

/** /si/sri-lanka, /si/sri-lanka/guesthouse-bookkeeping */
export function seoPath(lang: Lang, market: Market, page: PageId): string {
  return `/${lang}/${market.slug}${page === 'home' ? '' : `/${TOPIC_SLUG[page as Topic]}`}`;
}

/** The same page in every language of the country, for search engines: { "en-LK": "/en/…", …, "x-default": "/en/…" }. */
export function seoAlternates(market: Market, page: PageId): Record<string, string> {
  return {
    ...Object.fromEntries(market.languages.map((l) => [hreflang(market, l), seoPath(l, market, page)])),
    'x-default': seoPath(market.languages[0], market, page),
  };
}

/** Every page of every country in every language: for the sitemap and llms.txt. */
export function allSeoPages(): Array<{ market: Market; lang: Lang; page: PageId; path: string; url: string }> {
  const pages: PageId[] = ['home', ...TOPICS];
  return MARKETS.flatMap((market) =>
    market.languages.flatMap((lang) => pages.map((page) => ({ market, lang, page, path: seoPath(lang, market, page), url: `${SITE_URL}${seoPath(lang, market, page)}` }))),
  );
}
