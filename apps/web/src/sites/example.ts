import type { GuesthouseSite } from './types';

/** The example guesthouse of the demo, as its own page. Made up: the page says so. */
export const palmRest: GuesthouseSite = {
  slug: 'palm-rest',
  format: 'coast',
  name: 'Palm Rest',
  place: 'Mirissa',
  tagline: 'A quiet family guesthouse, five minutes from the beach.',
  points: ['Four rooms around a garden', 'Home-cooked rice and curry', 'Airport pickup on request'],
  hero: { kind: 'scene', scene: 'coast', alt: 'Palm trees and the sea at sunset' },
  photos: [],
  rooms: [
    { name: 'Garden room', sleeps: 2, priceMinor: 900_000, currency: 'LKR', points: ['Double bed', 'Fan', 'Own bathroom'], picture: { kind: 'scene', scene: 'garden', alt: 'Garden room' } },
    { name: 'Sea view', sleeps: 2, priceMinor: 3_500, currency: 'USD', points: ['Balcony', 'Air conditioning', 'Own bathroom'], picture: { kind: 'scene', scene: 'sea', alt: 'Sea view room' } },
    { name: 'Family room', sleeps: 4, priceMinor: 1_400_000, currency: 'LKR', points: ['Two double beds', 'Air conditioning', 'Own bathroom'], picture: { kind: 'scene', scene: 'family', alt: 'Family room' } },
    { name: 'Budget room', sleeps: 2, priceMinor: 650_000, currency: 'LKR', points: ['Double bed', 'Fan', 'Shared bathroom'], picture: { kind: 'scene', scene: 'budget', alt: 'Budget room' } },
  ],
  extras: [
    { icon: '🍳', name: 'Breakfast', priceMinor: 150_000, currency: 'LKR' },
    { icon: '🍛', name: 'Rice and curry', priceMinor: 200_000, currency: 'LKR' },
    { icon: '🧺', name: 'Laundry', priceMinor: 120_000, currency: 'LKR' },
    { icon: '🚗', name: 'Airport pickup', priceMinor: 1_200_000, currency: 'LKR' },
  ],
  goodToKnow: ['Check-in from 14:00, check-out until 11:00', 'We speak English and සිංහල', 'Pay in rupees, dollars or euros'],
  whatsapp: null,
  example: true,
};

const SITES: Record<string, GuesthouseSite> = { [palmRest.slug]: palmRest };

/** The made-up example at this address, or null (published guesthouses: published.ts). */
export function getExample(slug: string): GuesthouseSite | null {
  return SITES[slug.toLowerCase()] ?? null;
}
