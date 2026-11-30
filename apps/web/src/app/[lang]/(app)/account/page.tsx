import type { Metadata } from 'next';

import { AccountClient } from '@/components/AccountClient';
import { type LangParams, pageContext } from '@/lib/page';
import { pageMeta } from '@/lib/page-meta';
import { publicCloudConfig } from '@/lib/public-config';

/** Signed-in page: not for search engines (robots.txt keeps them out as well). */
export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang, d } = await pageContext(params);
  return pageMeta({ lang, path: '/account', title: d.meta.account_title, description: d.meta.account_description, index: false });
}

export default async function Account({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <>
      <h1>{d.account.title}</h1>
      <AccountClient lang={lang} t={d.account} pricing={{ start_monthly: d.pricing.start_monthly, start_yearly: d.pricing.start_yearly }} cloud={publicCloudConfig()} />
    </>
  );
}
