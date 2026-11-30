import { LANGS, type Lang } from '@homey/core';

/**
 * The browser build runs in one of two ways, decided when the page opens and kept for the tab:
 *  - demo:    opened with ?example=1 or ?demo=1. Example data, nothing leaves the browser.
 *  - account: anything else. The visitor is signed in on the website and works in their own
 *             guesthouse, the same one as on the phone.
 */
const MODE_KEY = 'homesty.mode';

function detectDemo(): boolean {
  try {
    const query = new URLSearchParams(globalThis.location?.search ?? '');
    if (query.get('example') === '1' || query.get('demo') === '1') {
      globalThis.sessionStorage?.setItem(MODE_KEY, 'demo');
      return true;
    }
    if (query.get('account') === '1') {
      globalThis.sessionStorage?.removeItem(MODE_KEY);
      return false;
    }
    return globalThis.sessionStorage?.getItem(MODE_KEY) === 'demo';
  } catch {
    return false;
  }
}

export const isDemo = detectDemo();
export const isWebAccount = !isDemo;

/** Where the app is served from: /app on the website, the root when run on its own. */
const BASE = process.env.EXPO_PUBLIC_BASE_URL ?? '';

/**
 * Opening the demo with ?example=1 (optionally &lang=si) fills an empty browser with the example
 * guesthouse, so a visitor lands in a living app instead of the set-up screens.
 */
export function demoRequest(): { language: Lang | null } | null {
  if (!isDemo) return null;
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

/**
 * The language in the address (?lang=si), also after a reload: for a screen shown before the
 * records could be opened (then there is no language chosen in the app to respect).
 */
export function pageLanguage(): Lang | null {
  try {
    const lang = new URLSearchParams(globalThis.location?.search ?? '').get('lang');
    return LANGS.includes(lang as Lang) ? (lang as Lang) : null;
  } catch {
    return null;
  }
}

/**
 * The browser's language when the app speaks it (English, Sinhala or Tamil), else null: the first
 * of the visitor's languages, as the browser lists them, that is one of the three.
 */
export function deviceLanguage(): Lang | null {
  try {
    const nav = globalThis.navigator as { languages?: readonly string[]; language?: string } | undefined;
    const tags = [...(nav?.languages ?? []), nav?.language ?? ''];
    for (const tag of tags) {
      const base = tag.toLowerCase().split(/[-_]/)[0];
      if (LANGS.includes(base as Lang)) return base as Lang;
    }
  } catch {
    /* no navigator */
  }
  return null;
}

/** Back to the website's home page, in the language the app is showing. */
export function demoHome(lang: Lang): void {
  globalThis.location?.assign(`/${lang}`);
}

/** Throw the demo's data away and open again: with the example guesthouse, or empty (the set-up screens). */
export function demoRestart(withExample: boolean, lang: Lang): void {
  // The number makes each request unique: the browser forgets its data once per request, not on every reload.
  globalThis.location?.assign(`${BASE || '/'}?demo=1&reset=${Date.now()}${withExample ? `&example=1&lang=${lang}` : ''}`);
}

/** From the demo to the visitor's own guesthouse: the app with their account (the website's sign-in first, when needed). */
export function openOwnGuesthouse(lang: Lang): void {
  globalThis.location?.assign(`${BASE}/?account=1&lang=${lang}`);
}

/**
 * Not signed in (any more): the website's sign-in page brings the visitor back here afterwards.
 * It opens in the language the visitor came with; without one the website picks the language
 * it remembers for this browser.
 */
export function goToSignIn(): void {
  let lang: string | null = null;
  try {
    lang = new URLSearchParams(globalThis.location?.search ?? '').get('lang');
  } catch {
    /* no address to read */
  }
  globalThis.location?.replace(LANGS.includes(lang as Lang) ? `/${lang}/login` : '/login');
}
