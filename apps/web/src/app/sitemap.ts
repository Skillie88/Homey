import type { MetadataRoute } from 'next';

import { SITE_URL, site } from '@/config';
import { SEO_UPDATED, allSeoPages, seoAlternates } from '@/seo';

const PAGES = ['', '/login', '/legal/terms', '/legal/privacy', '/legal/delete-account', '/legal/dpa'];

/** Every public page: the general pages in each language, then each country's pages in that country's languages. */
export default function sitemap(): MetadataRoute.Sitemap {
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
  return [...general, ...countries];
}
