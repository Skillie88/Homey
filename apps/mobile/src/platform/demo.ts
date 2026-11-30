import { LANGS, type Lang } from '@homey/core';

/**
 * How the app runs. On a phone there is one way: the owner's own set-up. The browser build knows
 * two more (see demo.web.ts): the demo, and a signed-in account.
 */
export const isDemo = false;
/** The browser, signed in on the website: the same guesthouse as on the phone. */
export const isWebAccount = false;

export function demoRequest(): { language: Lang | null } | null {
  return null;
}

/**
 * The phone's own language when the app speaks it (English, Sinhala or Tamil), else null. Read from
 * the locale the JavaScript engine reports, which follows the phone's language setting.
 */
export function deviceLanguage(): Lang | null {
  try {
    const base = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().split(/[-_]/)[0];
    return LANGS.includes(base as Lang) ? (base as Lang) : null;
  } catch {
    return null;
  }
}

/** The language in the address; a phone has none. */
export function pageLanguage(): Lang | null {
  return null;
}

/** The language the website asked for, when the demo is opened from it. */
export function demoLanguage(): Lang | null {
  return null;
}

export function demoHome(_lang: Lang): void {}

export function demoRestart(_withExample: boolean, _lang: Lang): void {}

/** From the demo to the visitor's own guesthouse (browser only). */
export function openOwnGuesthouse(_lang: Lang): void {}

/** Send the visitor to the website's sign-in page. */
export function goToSignIn(): void {}
