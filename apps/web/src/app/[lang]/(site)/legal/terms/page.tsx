import type { Metadata } from 'next';

import { LegalDoc, legalTexts } from '@/components/LegalDoc';
import { site } from '@/config';
import { terms } from '@/legal/terms';
import { type LangParams, pageContext } from '@/lib/page';
import { pageMeta } from '@/lib/page-meta';

export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang, d } = await pageContext(params);
  const { title, description } = legalTexts(d, 'terms');
  return pageMeta({ lang, path: '/legal/terms', title: `${title} – ${site.name}`, description });
}

export default async function Terms({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return <LegalDoc doc={terms} d={d} lang={lang} kind="terms" />;
}
