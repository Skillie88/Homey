import { OpenApp } from '@/components/OpenApp';
import { type LangParams, pageContext } from '@/lib/page';
import { publicCloudConfig } from '@/lib/public-config';

/**
 * Where signing in lands (the e-mail link and Google both come back here). The page takes the
 * sign-in over from the link and opens the app itself: the visitor's own guesthouse, in the browser.
 */
export default async function Dashboard({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return <OpenApp lang={lang} text={d.account.opening} cloud={publicCloudConfig()} />;
}
