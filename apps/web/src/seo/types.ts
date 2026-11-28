import type { Market, MarketWords } from '@/markets';

/**
 * The pages written for people who search for something specific ("guesthouse bookkeeping
 * Sri Lanka") and for answer engines that quote a page. One country page per country, plus one
 * page per topic. The address of a topic is the same in every language and country.
 */
export const TOPICS = ['bookkeeping', 'platforms', 'profit', 'offline'] as const;
export type Topic = (typeof TOPICS)[number];
export type PageId = 'home' | Topic;

export const TOPIC_SLUG: Record<Topic, string> = {
  bookkeeping: 'guesthouse-bookkeeping',
  platforms: 'booking-com-airbnb-commission',
  profit: 'profit-per-guest',
  offline: 'offline-accounting-app',
};

/** The screen of the app shown next to each page (apps/web/public/screens/<lang>/<name>.webp). */
export const PAGE_SHOT: Record<PageId, string> = { home: 'profit', bookkeeping: 'dashboard', platforms: 'checkout', profit: 'profit', offline: 'today' };

export function topicBySlug(slug: string): Topic | null {
  return TOPICS.find((t) => TOPIC_SLUG[t] === slug) ?? null;
}

export interface SeoSection {
  /** Set on the few sections that are also quoted elsewhere (llms.txt). Not translated. */
  id?: 'limits';
  h: string;
  p?: string[];
  li?: string[];
}

export interface SeoPage {
  /** <title>: what the search result shows. About 60 characters. */
  title: string;
  /** The line under the title in a search result. About 150 characters. */
  description: string;
  h1: string;
  /** The answer in two or three sentences: what an answer engine would quote. */
  lead: string;
  /** Three short points next to the phone. */
  points: string[];
  sections: SeoSection[];
  faq: Array<{ q: string; a: string }>;
  /** Short name of the page in links and in the breadcrumb. */
  link: string;
}

/** What the texts may use: the country's words in the page's language, and its prices written out. */
export interface Facts extends MarketWords {
  monthly: string;
  yearly: string;
  /** "Booking.com, Airbnb and Agoda", joined the way the language joins a list. */
  platforms: string;
  currency: string;
}

export interface SeoTexts {
  /** Labels shared by all pages. */
  ui: {
    facts_title: string;
    faq_title: string;
    more_title: string;
    updated: string;
    all_countries: string;
    /** Joins the platform names: (["A", "B", "C"]) => "A, B and C". */
    list: (items: readonly string[]) => string;
  };
  /** The block of plain facts shown on every page of a country: label and value. */
  facts: (f: Facts) => Array<[string, string]>;
  pages: Record<PageId, (f: Facts) => SeoPage>;
}

export type { Market };
