import type { MetadataRoute } from 'next';

import { SITE_URL } from '@/config';

/**
 * Search engines and answer engines (the crawlers of AI assistants fall under "*" too) read the
 * public pages; the app in the browser, the API and the signed-in pages are not for them.
 * /llms.txt gives language models the same facts in plain words.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: ['/api/', '/app$', '/app/', '/app?', '/*/dashboard', '/*/account', '/*/oauth/'] }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
