import { LANGS, type Lang } from '@homey/core';

/**
 * Browser build: opening the page with ?example=1 (optionally &lang=si) fills an empty browser
 * with the example guesthouse, so a visitor lands in a living app instead of the set-up screens.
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
