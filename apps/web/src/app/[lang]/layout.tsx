import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import type { ReactNode } from 'react';

import '../globals.css';
import { Header } from '@/components/Header';
import { isLang, site } from '@/config';
import { getDict } from '@/i18n';
import { publicCloudConfig } from '@/lib/public-config';

type Params = Promise<{ lang: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { lang } = await params;
  const d = getDict(isLang(lang) ? lang : site.defaultLanguage);
  return {
    title: d.meta.title,
    description: d.meta.description,
    alternates: { languages: Object.fromEntries(site.languages.map((l) => [l, `/${l}`])) },
    robots: { index: true, follow: true },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0f766e' };

export default async function LangLayout({ children, params }: { children: ReactNode; params: Params }) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  // Rendered per request: the Content-Security-Policy nonce set in proxy.ts must reach every script tag.
  await connection();
  const d = getDict(lang);
  return (
    <html lang={lang}>
      <body className={`lang-${lang}`}>
        <a className="skip" href="#main">
          {d.nav.skip}
        </a>
        <Header lang={lang} labels={d.nav} cloud={publicCloudConfig()} />
        <main id="main">
          <div className="wrap">{children}</div>
        </main>
        <footer className="footer">
          <div className="wrap">
            <div>
              <strong>{site.name}</strong> · {d.footer.tagline}
              <br />
              {d.footer.contact}: <a href={`mailto:${site.supportEmail}`}>{site.supportEmail}</a>
            </div>
            <nav aria-label={d.footer.legal}>
              <Link href={`/${lang}/legal/privacy`}>{d.legal.privacy}</Link>
              <Link href={`/${lang}/legal/terms`}>{d.legal.terms}</Link>
              <Link href={`/${lang}/legal/dpa`}>{d.legal.dpa}</Link>
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}
