import type { Metadata } from 'next';
import Link from 'next/link';

import { LoginClient } from '@/components/LoginClient';
import { LogoMark } from '@/components/Logo';
import { type LangParams, pageContext } from '@/lib/page';
import { pageMeta } from '@/lib/page-meta';
import { googleSignInEnabled, publicCloudConfig } from '@/lib/public-config';

export async function generateMetadata({ params }: { params: LangParams }): Promise<Metadata> {
  const { lang, d } = await pageContext(params);
  return pageMeta({ lang, path: '/login', title: d.meta.login_title, description: d.meta.login_description });
}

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
