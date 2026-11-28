import { SeoArticle } from '@/components/SeoArticle';
import { getDict } from '@/i18n';
import { published } from '@/lib/releases';
import { type SeoParams, resolveSeo, seoMetadata } from '@/lib/seo-route';

/** One topic for one country: /en/sri-lanka/guesthouse-bookkeeping. */
export const generateMetadata = ({ params }: { params: SeoParams }) => seoMetadata(params);

export default async function MarketTopic({ params }: { params: SeoParams }) {
  const { lang, market, page } = await resolveSeo(params);
  return <SeoArticle market={market} lang={lang} page={page} d={getDict(lang)} available={published().length > 0} />;
}
