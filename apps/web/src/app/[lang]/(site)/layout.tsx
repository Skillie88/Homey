import type { ReactNode } from 'react';

import { SiteFrame } from '@/components/SiteFrame';
import { type LangParams, pageContext } from '@/lib/page';

/** Frame of the public site: for visitors who have not downloaded the app or signed in yet. */
export default async function SiteLayout({ children, params }: { children: ReactNode; params: LangParams }) {
  const { lang } = await pageContext(params);
  return <SiteFrame lang={lang}>{children}</SiteFrame>;
}
