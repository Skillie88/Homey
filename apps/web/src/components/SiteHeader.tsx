'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { type Lang, demoUrl } from '@/config';
import type { Dict } from '@/i18n';
import { type PublicCloudConfig, useCloudSession } from '@/lib/supabase-browser';

import { LangMenu } from './LangMenu';
import { Logo } from './Logo';

/**
 * Menu of the public site, for visitors who have not downloaded or signed up yet.
 * Order: logo (home) · How it works · Prices · Questions · Demo · language · Sign in.
 * On a phone the links sit behind a menu button (a real button: aria-expanded, closes on a click on a
 * link, on a new page, on Escape and on a tap outside it), next to the logo, the language fold-out and the sign-in button.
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
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLElement>(null);
  // A new page closes the menu.
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape') return;
        setOpen(false);
        buttonRef.current?.focus();
      } else if (!menuRef.current?.contains(e.target as Node) && !buttonRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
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
        <Link className="btn small signin" href={session ? `/${lang}/dashboard` : `/${lang}/login`} data-testid="nav-signin">
          {session ? labels.open_app : labels.signin}
        </Link>
        <button type="button" className="menubtn" ref={buttonRef} aria-expanded={open} aria-controls="site-menu" aria-label={labels.menu} onClick={() => setOpen((v) => !v)} data-testid="menu-button">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            {open ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </div>
      <nav className="mobilenav" id="site-menu" ref={menuRef} aria-label={labels.main} hidden={!open} data-testid="menu">
        {links.map(([id, label]) => (
          <Link key={id} href={`/${lang}#${id}`} onClick={() => setOpen(false)}>
            {label}
          </Link>
        ))}
        <a href={demoUrl(lang)} onClick={() => setOpen(false)}>
          {labels.demo}
        </a>
      </nav>
    </header>
  );
}
