'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import type { Lang } from '@/config';
import type { Dict } from '@/i18n';
import { type PublicCloudConfig, useCloudSession } from '@/lib/supabase-browser';

import { LangMenu } from './LangMenu';
import { Logo } from './Logo';

const ICONS: Record<string, ReactNode> = {
  dashboard: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  account: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" />
    </>
  ),
};

/**
 * The signed-in area: no marketing links. A slim top bar (logo back to the home page, language,
 * log out), one narrow column, and the menu as a tab bar under the thumb on a phone or at the side
 * on a wide screen.
 */
export function AppShell({ lang, labels, cloud, children }: { lang: Lang; labels: Dict['nav']; cloud: PublicCloudConfig | null; children: ReactNode }) {
  const pathname = usePathname() ?? `/${lang}`;
  const rest = pathname.split('/').slice(2).join('/');
  const { client } = useCloudSession(cloud);
  const tabs: Array<[string, string]> = [
    ['dashboard', labels.dashboard],
    ['account', labels.account],
  ];
  const signOut = async () => {
    await client?.auth.signOut();
    window.location.assign(`/${lang}`);
  };
  return (
    <div className="appshell">
      <header className="topbar">
        <div className="topbar-in">
          <Link className="brand" href={`/${lang}`} data-testid="logo">
            <Logo />
          </Link>
          <span className="grow" />
          <LangMenu lang={lang} rest={rest} label={labels.language} />
          <button type="button" className="btn small ghost" onClick={() => void signOut()} data-testid="sign-out">
            {labels.signout}
          </button>
        </div>
      </header>
      <nav className="tabbar" aria-label={labels.main}>
        {tabs.map(([path, label]) => (
          <Link key={path} href={`/${lang}/${path}`} aria-current={rest.split('/')[0] === path ? 'page' : undefined} data-testid={`tab-${path}`}>
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              {ICONS[path]}
            </svg>
            <span>{label}</span>
          </Link>
        ))}
      </nav>
      <main id="main" className="appmain">
        {children}
      </main>
    </div>
  );
}
