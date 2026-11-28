import type { Lang } from '@homey/core';

/** On a phone there is no demo: the app always starts with the owner's own set-up. */
export function demoRequest(): { language: Lang | null } | null {
  return null;
}
