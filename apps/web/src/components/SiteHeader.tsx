'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import { type Lang, demoUrl } from '@/config';
import type { Dict } from '@/i18n';
import { type PublicCloudConfig, useCloudSession } from '@/lib/supabase-browser';

import { LangMenu } from './LangMenu';
import { Logo } from './Logo';

/**
 * Menu of the public site, for visitors who have not downloaded or signed up yet.
 * Order: logo (home) · How it works · Prices · Questions · Demo · language · Sign in.
 * On a phone only the logo, the language fold-out and the Log in button are shown.
 */
export function SiteHeader({ lang, labels, cloud }: { lang: Lang; labels: Dict['nav']; cloud: PublicCloudConfig | null }) {
  const pathname = usePathname() ?? `/${lang}`;
  const rest = pathname.split('/').slice(2).join('/');
  const { session } = useCloudSession(cloud);
  // Arrived here straight from the sign-in e-mail (the link carries the session): go on to the dashboard.
  const [fromLink] = useState(() => typeof window !== 'undefined' && /[#&](access_token|code)=/.test(window.location.hash + window.location.search.replace('?', '&')));
  useEffect(() => {
    if (fromLink && session) window.location.replace(`/${lang}/dashboard`);
  }, [fromLink, session, lang]);
  const links: Array<[string, string]> = [
    ['how', labels.how],
    ['prices', labels.pricing],
    ['faq', labels.faq],
  ];
  return (
    <header className="topbar">
      <div className="topbar-in">
        <Link className="brand" href={`/${lang}`} data-testid="logo">
          <Logo />
        </Link>
        <nav className="topnav" aria-label={labels.main}>
          {links.map(([id, label]) => (
            <Link key={id} href={`/${lang}#${id}`}>
              {label}
            </Link>
          ))}
          <a href={demoUrl(lang)} data-testid="nav-demo">
            {labels.demo}
          </a>
        </nav>
        <LangMenu lang={lang} rest={rest} label={labels.language} />
        <Link className="btn small" href={session ? `/${lang}/dashboard` : `/${lang}/login`} data-testid="nav-signin">
          {session ? labels.open_app : labels.signin}
        </Link>
      </div>
    </header>
  );
}
