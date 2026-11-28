'use client';

import { useEffect, useRef, useState } from 'react';

import type { Dict } from '@/i18n';

import { LogoMark } from './Logo';

const STARTED = 'homey:download-started';
const SOON = 'homey:download-soon';

/** 32-bit phones need the other file. Chrome on Android tells us; when it does not, the server picks a safe default. */
async function downloadUrl(): Promise<string> {
  try {
    const uaData = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(hints: string[]): Promise<{ bitness?: string }> } }).userAgentData;
    const bitness = (await uaData?.getHighEntropyValues(['bitness']))?.bitness;
    if (bitness === '64') return '/api/download?abi=arm64-v8a';
    if (bitness === '32') return '/api/download?abi=armeabi-v7a';
  } catch {
    /* fall through */
  }
  return '/api/download';
}

interface ButtonProps {
  label: string;
  soonLabel: string;
  available: boolean;
  className?: string;
  testId?: string;
}

/** One tap = the file starts downloading. No page in between. */
export function DownloadButton({ label, soonLabel, available, className = 'btn big', testId }: ButtonProps) {
  const [href, setHref] = useState('/api/download');
  useEffect(() => {
    if (available) void downloadUrl().then(setHref);
  }, [available]);

  if (!available) {
    return (
      <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(SOON))} data-testid={testId}>
        {soonLabel}
      </button>
    );
  }
  return (
    <a className={className} href={href} download onClick={() => window.dispatchEvent(new Event(STARTED))} data-testid={testId}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14" />
      </svg>
      {label}
    </a>
  );
}

/**
 * The download offer as a small notification that slides in: after a moment, or as soon as the
 * big button in the hero has scrolled away. After the tap it shows the three things left to do.
 */
export function DownloadPrompt({ t, available }: { t: Dict['home']; available: boolean }) {
  const [mode, setMode] = useState<'hidden' | 'offer' | 'steps' | 'soon'>('hidden');
  const dismissed = useRef(false);

  useEffect(() => {
    try {
      dismissed.current = sessionStorage.getItem('homey-prompt') === 'closed';
    } catch {
      /* private window */
    }
    const offer = () => {
      if (!dismissed.current) setMode((m) => (m === 'hidden' ? 'offer' : m));
    };
    const timer = window.setTimeout(offer, 3500);
    const hero = document.querySelector('[data-hero-cta]');
    const io = hero && 'IntersectionObserver' in window ? new IntersectionObserver(([e]) => !e.isIntersecting && offer()) : null;
    if (hero) io?.observe(hero);
    const started = () => setMode('steps');
    const soon = () => setMode('soon');
    window.addEventListener(STARTED, started);
    window.addEventListener(SOON, soon);
    return () => {
      window.clearTimeout(timer);
      io?.disconnect();
      window.removeEventListener(STARTED, started);
      window.removeEventListener(SOON, soon);
    };
  }, []);

  const close = () => {
    dismissed.current = true;
    try {
      sessionStorage.setItem('homey-prompt', 'closed');
    } catch {
      /* private window */
    }
    setMode('hidden');
  };

  return (
    <aside className={`prompt${mode === 'hidden' ? '' : ' show'}`} inert={mode === 'hidden'} aria-live="polite" data-testid="download-prompt" data-mode={mode}>
      <span className="prompt-icon">
        <LogoMark />
      </span>
      <div className="prompt-body">
        {mode === 'steps' ? (
          <>
            <strong>{t.steps_title}</strong>
            <ol>
              {t.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </>
        ) : (
          <>
            <strong>{t.prompt_title}</strong>
            <span>{mode === 'soon' ? t.soon_text : t.prompt_text}</span>
          </>
        )}
      </div>
      {mode === 'offer' || mode === 'hidden' ? (
        <DownloadButton label={t.cta_short} soonLabel={t.cta_soon} available={available} className="btn small" testId="prompt-download" />
      ) : null}
      <button type="button" className="prompt-close" onClick={close} aria-label={t.close}>
        ×
      </button>
    </aside>
  );
}
