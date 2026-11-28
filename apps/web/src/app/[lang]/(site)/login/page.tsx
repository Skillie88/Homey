import Link from 'next/link';

import { LoginClient } from '@/components/LoginClient';
import { LogoMark } from '@/components/Logo';
import { type LangParams, pageContext } from '@/lib/page';
import { googleSignInEnabled, publicCloudConfig } from '@/lib/public-config';

export default async function Login({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <div className="wrap door screen">
      <span className="door-icon">
        <LogoMark />
      </span>
      <h1>{d.account.sign_in_title}</h1>
      <LoginClient lang={lang} t={d.account} cloud={publicCloudConfig()} google={await googleSignInEnabled()} />
      <p className="reassure center">
        {d.account.no_account} <Link href={`/${lang}`}>{d.home.cta_short}</Link>
      </p>
    </div>
  );
}
