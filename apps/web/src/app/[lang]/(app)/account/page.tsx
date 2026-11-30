import { AccountClient } from '@/components/AccountClient';
import { type LangParams, pageContext } from '@/lib/page';
import { publicCloudConfig } from '@/lib/public-config';

export default async function Account({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <>
      <h1>{d.account.title}</h1>
      <AccountClient lang={lang} t={d.account} pricing={{ start_monthly: d.pricing.start_monthly, start_yearly: d.pricing.start_yearly }} cloud={publicCloudConfig()} />
    </>
  );
}
