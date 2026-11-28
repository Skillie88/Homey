import type { ReactNode } from 'react';

import { AppShell } from '@/components/AppShell';
import { type LangParams, pageContext } from '@/lib/page';
import { publicCloudConfig } from '@/lib/public-config';

/** Frame of the signed-in area. The pages inside send visitors without a session to the log-in page. */
export default async function AppLayout({ children, params }: { children: ReactNode; params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <AppShell lang={lang} labels={d.nav} cloud={publicCloudConfig()}>
      {children}
    </AppShell>
  );
}
