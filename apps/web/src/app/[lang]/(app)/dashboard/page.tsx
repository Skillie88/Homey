import { PAID_CATEGORIES, RECEIVED_CATEGORIES } from '@homey/core';

import { DashboardClient } from '@/components/DashboardClient';
import { type LangParams, pageContext } from '@/lib/page';
import { publicCloudConfig } from '@/lib/public-config';

export default async function Dashboard({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <DashboardClient
      lang={lang}
      t={d.dashboard}
      errorText={d.account.error}
      loadingText={d.account.loading}
      cloud={publicCloudConfig()}
      // The definitions of "received" and "paid" come from the app's ledger, so both always agree.
      categories={{ received: [...RECEIVED_CATEGORIES], paid: [...PAID_CATEGORIES] }}
    />
  );
}
