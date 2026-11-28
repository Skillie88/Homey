'use client';

import { useState } from 'react';

import type { Dict } from '@/i18n';

/** Where the browser build of the app keeps its database (apps/mobile/src/platform/database.web.ts). */
const STORE_KEY = 'homey.db.v1';

/**
 * The real app, built for the browser, in a frame. It opens with the example guesthouse; the
 * visitor can start again, or start empty and go through the set-up like a new owner would.
 */
export function DemoFrame({ lang, t }: { lang: string; t: Dict['demo'] }) {
  const example = `/demo-app?example=1&lang=${lang}`;
  const [src, setSrc] = useState(example);
  const [round, setRound] = useState(0);

  const restart = (withExample: boolean) => {
    try {
      window.localStorage.removeItem(STORE_KEY);
    } catch {
      /* private window: the app then starts empty anyway */
    }
    setSrc(withExample ? example : '/demo-app');
    setRound((n) => n + 1);
  };

  return (
    <div className="demo">
      <div className="demo-text">
        <h1>{t.title}</h1>
        <ul className="checks">
          {t.points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
        <div className="demo-actions">
          <button type="button" className="btn ghost small" onClick={() => restart(true)} data-testid="demo-restart">
            {t.restart}
          </button>
          <button type="button" className="btn ghost small" onClick={() => restart(false)} data-testid="demo-empty">
            {t.empty}
          </button>
          <a className="btn ghost small" href={src} data-testid="demo-full">
            {t.full}
          </a>
        </div>
        <p className="reassure">{t.loading_hint}</p>
      </div>
      <div className="demo-phone">
        <iframe key={round} src={src} title={t.frame} data-testid="demo-frame" />
      </div>
    </div>
  );
}
