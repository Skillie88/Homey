import type { Metadata } from 'next';

import { OpenApp } from '@/components/OpenApp';
import { type LangParams, pageContext } from '@/lib/page';
import { pageMeta } from '@/lib/page-meta';
import { publicCloudConfig } from '@/lib/public-config';

/** Signed-in page: not for search engines (robots.txt keeps them out as well). */
export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang, d } = await pageContext(params);
  return pageMeta({ lang, path: '/dashboard', title: `${d.nav.open_app} – Homesty`, description: d.account.opening, index: false });
}

/**
 * Where signing in lands (the e-mail link and Google both come back here). The page takes the
 * sign-in over from the link and opens the app itself: the visitor's own guesthouse, in the browser.
 */
export default async function Dashboard({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return <OpenApp lang={lang} text={d.account.opening} cloud={publicCloudConfig()} />;
}
