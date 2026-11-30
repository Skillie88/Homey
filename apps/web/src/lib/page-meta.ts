import type { Metadata } from 'next';

import { type Lang, site } from '@/config';

import { shareMeta } from './share';

/**
 * The head of one page of the site: its own title and description, its own address as canonical,
 * and the same page in every language as alternates (never the home page). A page that must stay
 * out of search results (the signed-in area, the sign-in consent) passes `index: false`.
 */
export function pageMeta({ lang, path = '', title, description, index = true }: { lang: Lang; path?: string; title: string; description: string; index?: boolean }): Metadata {
  const own = `/${lang}${path}`;
  return {
    title,
    description,
    alternates: {
      canonical: own,
      languages: { ...Object.fromEntries(site.languages.map((l) => [l, `/${l}${path}`])), 'x-default': `/${site.defaultLanguage}${path}` },
    },
    robots: index ? { index: true, follow: true } : { index: false, follow: false },
    ...shareMeta(title, description, own),
  };
}
