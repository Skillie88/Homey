import type { SiteDesign } from '@homey/core';

/**
 * Everything a guesthouse's own page shows. The example (example.ts) is filled in by hand; a Cloud
 * guesthouse's page is filled from what the owner typed in the app under "My website", their
 * photos, and their rooms (published.ts). Fields the owner cannot fill are empty for those pages.
 */
export type Picture =
  /** A photo the owner uploaded. Width and height let the browser keep room for it while it loads. */
  | { kind: 'photo'; src: string; alt: string; width?: number; height?: number }
  /** A drawn stand-in, used by the example page (no real photos exist for it). */
  | { kind: 'scene'; scene: 'coast' | 'garden' | 'sea' | 'family' | 'budget'; alt: string };

export interface SiteRoom {
  name: string;
  sleeps?: number;
  /** Price per night in minor units of `currency`; absent when the owner does not show prices. */
  priceMinor?: number;
  currency?: string;
  points?: string[];
  picture?: Picture;
}

export interface SiteExtra {
  icon: string;
  name: string;
  priceMinor: number;
  currency: string;
}

export interface GuesthouseSite {
  slug: string;
  /** Which of the three designs the owner picked. */
  format: SiteDesign;
  name: string;
  place: string;
  tagline: string;
  /** A few lines about the place, as the owner wrote them. */
  about?: string;
  points: string[];
  /** The big picture at the top; null shows the name on a coloured band. */
  hero: Picture | null;
  /** The other photos, in the owner's order. */
  photos: Picture[];
  rooms: SiteRoom[];
  extras: SiteExtra[];
  /** Short facts: check-in time, languages spoken, how to pay. */
  goodToKnow: string[];
  /** WhatsApp number in international form without "+", or null. */
  whatsapp: string | null;
  phone?: string | null;
  email?: string | null;
  /** The owner's own Google Maps link; without one the page searches Maps for name and place. */
  map?: string | null;
  /** True for the made-up example, which says so on the page. Its WhatsApp button lets the guest pick a chat. */
  example?: boolean;
}
