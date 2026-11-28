import type { MetadataRoute } from 'next';

import { SITE_URL, site } from '@/config';

const PAGES = ['', '/login', '/legal/terms', '/legal/privacy', '/legal/dpa'];

/** Every public page, in each language, with the other languages as alternates. */
export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.flatMap((page) =>
    site.languages.map((lang) => ({
      url: `${SITE_URL}/${lang}${page}`,
      changeFrequency: page === '' ? ('weekly' as const) : ('monthly' as const),
      priority: page === '' ? 1 : 0.3,
      alternates: { languages: Object.fromEntries(site.languages.map((l) => [l, `${SITE_URL}/${l}${page}`])) },
    })),
  );
}
