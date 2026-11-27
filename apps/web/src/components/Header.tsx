'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { type Lang, site } from '@/config';
import { LANG_LABEL } from '@/i18n';

interface Props {
  lang: Lang;
  labels: { home: string; download: string; pricing: string; account: string; dashboard: string };
}

/** Navigation plus a one-click language switch that keeps the visitor on the same page. */
export function Header({ lang, labels }: Props) {
  const pathname = usePathname() ?? `/${lang}`;
  const rest = pathname.split('/').slice(2).join('/');
  const links: Array<[string, string]> = [
    ['', labels.home],
    ['download', labels.download],
    ['pricing', labels.pricing],
    ['dashboard', labels.dashboard],
    ['account', labels.account],
  ];
  return (
    <header className="header">
      <div className="wrap">
        <Link className="brand" href={`/${lang}`}>
          {site.name}
        </Link>
        <nav className="nav" aria-label="Main">
          {links.map(([path, label]) => (
            <Link key={path} href={`/${lang}${path ? `/${path}` : ''}`} aria-current={rest === path ? 'page' : undefined}>
              {label}
            </Link>
          ))}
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
