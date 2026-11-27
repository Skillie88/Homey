'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { type Lang, site } from '@/config';
import { LANG_LABEL } from '@/i18n';
import { type PublicCloudConfig, useCloudSession } from '@/lib/supabase-browser';

interface Props {
  lang: Lang;
  labels: { home: string; download: string; pricing: string; account: string; dashboard: string; signin: string; signout: string; open_app: string };
  cloud: PublicCloudConfig | null;
}

/** Paths (after the language) that belong to the signed-in area. Everything else is the public site. */
export const APP_PATHS = ['dashboard', 'account'];

/**
 * Two separate menus:
 *  - public site (visitors who have not downloaded or signed up): Home, Download, Prices + "Sign in";
 *  - signed-in area: Dashboard, My account + "Sign out". No marketing links in there.
 * The one-click language switch is in both and keeps the visitor on the same page.
 */
export function Header({ lang, labels, cloud }: Props) {
  const pathname = usePathname() ?? `/${lang}`;
  const rest = pathname.split('/').slice(2).join('/');
  const inApp = APP_PATHS.includes(rest.split('/')[0]);
  const { client, session } = useCloudSession(cloud);

  const links: Array<[string, string]> = inApp
    ? [
        ['dashboard', labels.dashboard],
        ['account', labels.account],
      ]
    : [
        ['', labels.home],
        ['download', labels.download],
        ['pricing', labels.pricing],
      ];

  const signOut = async () => {
    await client?.auth.signOut();
    window.location.assign(`/${lang}`);
  };

  return (
    <header className={`header${inApp ? ' app' : ''}`}>
      <div className="wrap">
        <Link className="brand" href={inApp ? `/${lang}/dashboard` : `/${lang}`}>
          {site.name}
        </Link>
        <nav className="nav" aria-label="Main">
          {links.map(([path, label]) => (
            <Link key={path} href={`/${lang}${path ? `/${path}` : ''}`} aria-current={rest === path ? 'page' : undefined}>
              {label}
            </Link>
          ))}
          {inApp ? (
            <button type="button" className="navbtn" onClick={() => void signOut()} data-testid="sign-out">
              {labels.signout}
            </button>
          ) : (
            <Link className="navbtn" href={session ? `/${lang}/dashboard` : `/${lang}/login`} data-testid="nav-signin">
              {session ? labels.open_app : labels.signin}
            </Link>
          )}
        </nav>
        <div className="langs" aria-label="Language">
          {site.languages.map((l) => (
            // A plain link, not client-side navigation: the server sets the language cookie on the way.
            <a key={l} href={`/${l}${rest ? `/${rest}` : ''}`} lang={l} hrefLang={l} aria-current={l === lang ? 'true' : undefined} data-testid={`lang-${l}`}>
              {LANG_LABEL[l]}
            </a>
          ))}
        </div>
      </div>
    </header>
  );
}
