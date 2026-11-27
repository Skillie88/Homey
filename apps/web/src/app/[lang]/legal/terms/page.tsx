import { LegalDoc } from '@/components/LegalDoc';
import { terms } from '@/legal/terms';
import { type LangParams, pageContext } from '@/lib/page';

export default async function Terms({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return <LegalDoc doc={terms} d={d} lang={lang} template />;
}
