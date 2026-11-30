import type { Metadata } from 'next';

import { LegalDoc, legalTexts } from '@/components/LegalDoc';
import { site } from '@/config';
import { privacy } from '@/legal/privacy';
import { type LangParams, pageContext } from '@/lib/page';
import { pageMeta } from '@/lib/page-meta';

export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang, d } = await pageContext(params);
  const { title, description } = legalTexts(d, 'privacy');
  return pageMeta({ lang, path: '/legal/privacy', title: `${title} – ${site.name}`, description });
}

export default async function Privacy({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return <LegalDoc doc={privacy} d={d} lang={lang} kind="privacy" />;
}
