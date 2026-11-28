import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import type { ReactNode } from 'react';

import '../globals.css';
import { SITE_URL, isLang, site } from '@/config';
import { getDict } from '@/i18n';

type Params = Promise<{ lang: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { lang } = await params;
  const d = getDict(isLang(lang) ? lang : site.defaultLanguage);
  const share = { url: '/brand/homesty-share.png', width: 1200, height: 630, alt: site.name };
  return {
    metadataBase: new URL(SITE_URL),
    applicationName: site.name,
    title: d.meta.title,
    description: d.meta.description,
    alternates: { languages: Object.fromEntries(site.languages.map((l) => [l, `/${l}`])) },
    robots: { index: true, follow: true },
    // What WhatsApp, Facebook and others show next to a link to the site.
    openGraph: { type: 'website', siteName: site.name, title: d.meta.title, description: d.meta.description, images: [share] },
    twitter: { card: 'summary_large_image', title: d.meta.title, description: d.meta.description, images: [share.url] },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0f766e' };

/** The public site and the signed-in area each bring their own frame: see (site)/layout and (app)/layout. */
export default async function LangLayout({ children, params }: { children: ReactNode; params: Params }) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  // Rendered per request: the Content-Security-Policy nonce set in proxy.ts must reach every script tag.
  await connection();
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang={lang} suppressHydrationWarning>
      <body className={`lang-${lang}`}>
        {/* Before first paint: only with scripts running may blocks start hidden and rise into view. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
        {children}
      </body>
    </html>
  );
}
