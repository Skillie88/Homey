/**
 * Everything a guesthouse's own page shows. Today the one example below is filled in by hand; for
 * Cloud properties the same shape will be filled from what the owner keeps in the app (name, rooms,
 * prices, extras) plus the photos and few lines they add for the page.
 */
export type Picture =
  /** A photo the owner uploaded. */
  | { kind: 'photo'; src: string; alt: string }
  /** A drawn stand-in, used by the example page (no real photos exist for it). */
  | { kind: 'scene'; scene: 'coast' | 'garden' | 'sea' | 'family' | 'budget'; alt: string };

export interface SiteRoom {
  name: string;
  sleeps: number;
  /** Price per night in minor units of `currency`. */
  priceMinor: number;
  currency: 'LKR' | 'USD' | 'EUR';
  points: string[];
  picture: Picture;
}

export interface SiteExtra {
  icon: string;
  name: string;
  priceMinor: number;
  currency: 'LKR' | 'USD' | 'EUR';
}

export interface GuesthouseSite {
  slug: string;
  /** Which of the page formats the owner picked. */
  format: 'coast';
  name: string;
  place: string;
  tagline: string;
  points: string[];
  hero: Picture;
  rooms: SiteRoom[];
  extras: SiteExtra[];
  /** Short facts: check-in time, languages spoken, how to pay. */
  goodToKnow: string[];
  /** WhatsApp number in international form without "+", or null: the button then lets the guest pick a chat. */
  whatsapp: string | null;
  /** True for the made-up example, which says so on the page. */
  example?: boolean;
}
