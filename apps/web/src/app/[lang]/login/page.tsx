import Link from 'next/link';

import { LoginClient } from '@/components/LoginClient';
import { type LangParams, pageContext } from '@/lib/page';
import { publicCloudConfig } from '@/lib/public-config';

export default async function Login({ params }: { params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <>
      <h1>{d.account.sign_in_title}</h1>
      <LoginClient lang={lang} t={d.account} cloud={publicCloudConfig()} />
      <p className="muted">
        {d.account.no_account}{' '}
        <Link href={`/${lang}/download`}>{d.home.cta_download}</Link>
      </p>
    </>
  );
}
