import type { Lang } from '@homey/core';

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

/** The language the website asked for, when the demo is opened from it. */
export function demoLanguage(): Lang | null {
  return null;
}

export function demoHome(_lang: Lang): void {}

export function demoRestart(_withExample: boolean, _lang: Lang): void {}

/** Send the visitor to the website's sign-in page. */
export function goToSignIn(): void {}
