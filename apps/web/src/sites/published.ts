import 'server-only';

import { SITE_DESIGNS, type SiteDesign } from '@homey/core';
import { cache } from 'react';

import type { Lang } from '@/config';
import { fill, getDict } from '@/i18n';
import { cloudEnv, service } from '@/lib/supabase-server';

import type { GuesthouseSite, Picture } from './types';

/** What public.site_page returns (supabase/migrations/0008_sites.sql, rooms since 0010_sites_free.sql: the ones the app sent). */
interface SitePage {
  slug: string;
  design: string;
  updated_at: string;
  content: {
    name?: string;
    place?: string;
    tagline?: string;
    about?: string;
    whatsapp?: string;
    phone?: string;
    email?: string;
    show_prices?: boolean;
    photos?: Array<{ path: string; w: number; h: number }>;
    map?: string;
  };
  rooms: Array<{ name: string; rate_minor?: number; currency?: string }>;
}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/;
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Public address of a photo in the bucket "site-photos". */
export function photoUrl(supabaseUrl: string, path: string): string {
  return `${supabaseUrl}/storage/v1/object/public/site-photos/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * A guesthouse's published website, read with the secret key. Null when the address is unknown,
 * the page is offline or its Cloud plan is not active (0014_sites_premium.sql), or this site has no Supabase. Called by the page
 * and its metadata; `cache` makes that one request.
 */
export const publishedSite = cache(async (slug: string, lang: Lang): Promise<GuesthouseSite | null> => {
  const env = cloudEnv();
  const key = slug.toLowerCase();
  if (!env || !SLUG.test(key)) return null;
  const page = await service<SitePage | null>(env, 'rpc/site_page', { method: 'POST', body: JSON.stringify({ p_slug: key }) });
  if (!page) return null;
  const c = page.content ?? {};
  const name = text(c.name);
  const photoAlt = (n: number) => fill(getDict(lang).stay.photo_alt, { name, n });
  const pictures: Picture[] = (c.photos ?? []).map((p, i) => ({ kind: 'photo', src: photoUrl(env.url, p.path), alt: photoAlt(i + 1), width: p.w, height: p.h }));
  return {
    slug: page.slug,
    format: (SITE_DESIGNS as readonly string[]).includes(page.design) ? (page.design as SiteDesign) : 'coast',
    name,
    place: text(c.place),
    tagline: text(c.tagline),
    about: text(c.about) || undefined,
    points: [],
    hero: pictures[0] ?? null,
    photos: pictures.slice(1),
    rooms: page.rooms.map((r) => ({ name: r.name, ...(typeof r.rate_minor === 'number' && r.currency ? { priceMinor: r.rate_minor, currency: r.currency } : {}) })),
    extras: [],
    goodToKnow: [],
    whatsapp: text(c.whatsapp) || null,
    phone: text(c.phone) || null,
    email: text(c.email) || null,
    map: text(c.map) || null,
  };
});

/** Every address shown right now, for the sitemap. Empty when Supabase is not set up or not reachable. */
export async function publishedSlugs(): Promise<Array<{ slug: string; updatedAt: string }>> {
  const env = cloudEnv();
  if (!env) return [];
  try {
    const rows = await service<Array<{ slug: string; updated_at: string }>>(env, 'rpc/published_sites', { method: 'POST', body: '{}' });
    return (rows ?? []).filter((r) => SLUG.test(r.slug)).map((r) => ({ slug: r.slug, updatedAt: r.updated_at }));
  } catch {
    return [];
  }
}
