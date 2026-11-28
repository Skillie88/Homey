import { LANGS, type Lang } from '@homey/core';

/** The browser build is the demo on the website: example data, a way back to the site, a way to start over. */
export const isDemo = true;

/** Where the app is served from: /demo-app on the website, the root when run on its own. */
const BASE = process.env.EXPO_PUBLIC_BASE_URL ?? '';

/**
 * Opening the page with ?example=1 (optionally &lang=si) fills an empty browser with the example
 * guesthouse, so a visitor lands in a living app instead of the set-up screens.
 */
export function demoRequest(): { language: Lang | null } | null {
  try {
    const query = new URLSearchParams(globalThis.location?.search ?? '');
    if (query.get('example') !== '1') return null;
    const lang = query.get('lang');
    return { language: LANGS.includes(lang as Lang) ? (lang as Lang) : null };
  } catch {
    return null;
  }
}

/**
 * The language the website asked for (?lang=si), when the visitor arrives from it. A reload of the
 * same address does not count: by then the visitor may have picked another language in the app.
 */
let languageTaken = false;
export function demoLanguage(): Lang | null {
  // Once per page view: afterwards the language button in the app decides.
  if (languageTaken) return null;
  languageTaken = true;
  try {
    const lang = new URLSearchParams(globalThis.location?.search ?? '').get('lang');
    if (!LANGS.includes(lang as Lang)) return null;
    const how = (globalThis.performance?.getEntriesByType?.('navigation')[0] as { type?: string } | undefined)?.type;
    return how === 'reload' ? null : (lang as Lang);
  } catch {
    return null;
  }
}

/** Back to the website's home page, in the language the app is showing. */
export function demoHome(lang: Lang): void {
  globalThis.location?.assign(`/${lang}`);
}

/** Throw the browser's data away and open again: with the example guesthouse, or empty (the set-up screens). */
export function demoRestart(withExample: boolean, lang: Lang): void {
  // The number makes each request unique: the browser forgets its data once per request, not on every reload.
  globalThis.location?.assign(`${BASE || '/'}?reset=${Date.now()}${withExample ? `&example=1&lang=${lang}` : ''}`);
}
