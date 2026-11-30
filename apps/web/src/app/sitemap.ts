import type { MetadataRoute } from 'next';

import { SITE_URL, site } from '@/config';
import { SEO_UPDATED, allSeoPages, seoAlternates } from '@/seo';
import { publishedSlugs } from '@/sites/published';

// Only pages that may be indexed. The signed-in pages (account, dashboard) and the consent screen are noindex and disallowed in robots.txt, so they are not listed.
const PAGES = ['', '/login', '/legal/terms', '/legal/privacy', '/legal/delete-account', '/legal/dpa'];

// Guesthouses publish and take their websites offline at any time: read the list on each request.
export const dynamic = 'force-dynamic';

/**
 * Every public page: the general pages in each language, each country's pages in that country's
 * languages, and every guesthouse website that is online (none when Supabase is not reachable).
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const general = PAGES.flatMap((page) =>
    site.languages.map((lang) => ({
      url: `${SITE_URL}/${lang}${page}`,
      changeFrequency: page === '' ? ('weekly' as const) : ('monthly' as const),
      priority: page === '' ? 1 : 0.3,
      alternates: { languages: Object.fromEntries(site.languages.map((l) => [l, `${SITE_URL}/${l}${page}`])) },
    })),
  );
  const countries = allSeoPages().map(({ market, page, url }) => ({
    url,
    lastModified: SEO_UPDATED,
    changeFrequency: 'monthly' as const,
    priority: page === 'home' ? 0.9 : 0.7,
    alternates: { languages: Object.fromEntries(Object.entries(seoAlternates(market, page)).map(([code, path]) => [code, `${SITE_URL}${path}`])) },
  }));
  const guesthouses = (await publishedSlugs()).flatMap(({ slug, updatedAt }) =>
    site.languages.map((lang) => ({
      url: `${SITE_URL}/${lang}/stay/${slug}`,
      lastModified: updatedAt,
      changeFrequency: 'weekly' as const,
      priority: 0.6,
      alternates: { languages: Object.fromEntries(site.languages.map((l) => [l, `${SITE_URL}/${l}/stay/${slug}`])) },
    })),
  );
  return [...general, ...countries, ...guesthouses];
}
