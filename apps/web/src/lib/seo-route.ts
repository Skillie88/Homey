import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';

import { type Lang, isLang } from '@/config';
import { type Market, marketBySlug } from '@/markets';
import { type PageId, seoAlternates, seoPage, seoPath, topicBySlug } from '@/seo';

import { shareMeta } from './share';

export type SeoParams = Promise<{ lang: string; market: string; topic?: string }>;

/**
 * Which country page or topic page an address means. An unknown country or topic is a 404; a
 * country that has no pages in the visitor's language sends them to its English page.
 */
export async function resolveSeo(params: SeoParams): Promise<{ lang: Lang; market: Market; page: PageId }> {
  const { lang, market: slug, topic } = await params;
  const market = marketBySlug(slug);
  if (!isLang(lang) || !market) notFound();
  const page: PageId | null = topic === undefined ? 'home' : topicBySlug(topic);
  if (!page) notFound();
  if (!market.languages.includes(lang)) redirect(seoPath(market.languages[0], market, page));
  return { lang, market, page };
}

export async function seoMetadata(params: SeoParams): Promise<Metadata> {
  const { lang, market, page } = await resolveSeo(params);
  const content = seoPage(market, lang, page);
  const path = seoPath(lang, market, page);
  return {
    title: content.title,
    description: content.description,
    alternates: { canonical: path, languages: seoAlternates(market, page) },
    ...shareMeta(content.title, content.description, path),
  };
}
