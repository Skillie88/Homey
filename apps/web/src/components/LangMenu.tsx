'use client';

import { useEffect, useRef } from 'react';

import { type Lang, site } from '@/config';
import { LANG_LABEL } from '@/i18n';

const SHORT: Record<Lang, string> = { en: 'EN', si: 'සිං', ta: 'த' };

/** Small fold-out in the top right corner. Switching keeps the visitor on the same page. */
export function LangMenu({ lang, rest, label }: { lang: Lang; rest: string; label: string }) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const close = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, []);

  return (
    <details className="langmenu" ref={ref}>
      <summary data-testid="lang-menu">
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3c2.6 2.8 3.9 5.8 3.9 9s-1.3 6.2-3.9 9c-2.6-2.8-3.9-5.8-3.9-9S9.4 5.8 12 3Z" />
        </svg>
        {/* The name comes from the content of the summary (an aria-label on it is not passed on by every browser): "Language: English". */}
        <span className="sr-only">{`${label}: ${LANG_LABEL[lang]}`}</span>
        <span aria-hidden="true">{SHORT[lang]}</span>
      </summary>
      <div className="langmenu-list">
        {site.languages.map((l) => (
          // A plain link, not client-side navigation: the server sets the language cookie on the way.
          <a key={l} href={`/${l}${rest ? `/${rest}` : ''}`} lang={l} hrefLang={l} aria-current={l === lang ? 'true' : undefined} data-testid={`lang-${l}`}>
            {LANG_LABEL[l]}
          </a>
        ))}
      </div>
    </details>
  );
}
