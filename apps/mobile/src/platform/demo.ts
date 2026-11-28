import type { Lang } from '@homey/core';

/** On a phone there is no demo: the app always starts with the owner's own set-up. */
export const isDemo = false;

export function demoRequest(): { language: Lang | null } | null {
  return null;
}

/** The language the website asked for, when the demo is opened from it. */
export function demoLanguage(): Lang | null {
  return null;
}

export function demoHome(_lang: Lang): void {}

export function demoRestart(_withExample: boolean, _lang: Lang): void {}
