import Link from 'next/link';
import type { ReactNode } from 'react';

import { Logo } from '@/components/Logo';
import { Motion } from '@/components/Motion';
import { SiteHeader } from '@/components/SiteHeader';
import { site } from '@/config';
import { type LangParams, pageContext } from '@/lib/page';
import { publicCloudConfig } from '@/lib/public-config';

/** Frame of the public site: for visitors who have not downloaded the app or signed in yet. */
export default async function SiteLayout({ children, params }: { children: ReactNode; params: LangParams }) {
  const { lang, d } = await pageContext(params);
  return (
    <>
      <a className="skip" href="#main">
        {d.nav.skip}
      </a>
      <SiteHeader lang={lang} labels={d.nav} cloud={publicCloudConfig()} />
      <main id="main">{children}</main>
      <footer className="footer">
        <div className="wrap">
          <div>
            <Logo />
            <p>{d.footer.tagline}</p>
            <a href={`mailto:${site.supportEmail}`}>{site.supportEmail}</a>
          </div>
          <nav aria-label={d.footer.legal}>
            <Link href={`/${lang}/legal/privacy`}>{d.legal.privacy}</Link>
            <Link href={`/${lang}/legal/terms`}>{d.legal.terms}</Link>
            <Link href={`/${lang}/legal/dpa`}>{d.legal.dpa}</Link>
            <a href="/api/checksums">{d.footer.checksums}</a>
          </nav>
          <p className="fine">{d.footer.trademarks}</p>
        </div>
      </footer>
      <Motion />
    </>
  );
}
