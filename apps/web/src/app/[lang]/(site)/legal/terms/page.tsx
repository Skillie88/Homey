import type { Metadata } from 'next';

import { LegalDoc } from '@/components/LegalDoc';
import { site } from '@/config';
import { terms } from '@/legal/terms';
import { type LangParams, pageContext } from '@/lib/page';

export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang } = await params;
  return { title: `${terms.title} – ${site.name}`, description: terms.intro?.[0], alternates: { canonical: `/${lang}/legal/terms` } };
}

export default async function Terms({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return <LegalDoc doc={terms} d={d} lang={lang} />;
}
