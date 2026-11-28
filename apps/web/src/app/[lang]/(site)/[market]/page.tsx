import { SeoArticle } from '@/components/SeoArticle';
import { getDict } from '@/i18n';
import { published } from '@/lib/releases';
import { type SeoParams, resolveSeo, seoMetadata } from '@/lib/seo-route';

/** The home page of one country, in one of its languages: /en/sri-lanka, /si/sri-lanka. */
export const generateMetadata = ({ params }: { params: SeoParams }) => seoMetadata(params);

export default async function MarketHome({ params }: { params: SeoParams }) {
  const { lang, market, page } = await resolveSeo(params);
  return <SeoArticle market={market} lang={lang} page={page} d={getDict(lang)} available={published().length > 0} />;
}
