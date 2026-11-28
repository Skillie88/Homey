import type { Metadata } from 'next';

import { LegalDoc } from '@/components/LegalDoc';
import { site } from '@/config';
import { shareMeta } from '@/lib/share';
import { terms } from '@/legal/terms';
import { type LangParams, pageContext } from '@/lib/page';

export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang } = await params;
  const title = `${terms.title} – ${site.name}`;
  return { title, description: terms.intro?.[0], alternates: { canonical: `/${lang}/legal/terms` }, ...shareMeta(title, terms.intro?.[0] ?? title) };
}

export default async function Terms({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return <LegalDoc doc={terms} d={d} lang={lang} />;
}
