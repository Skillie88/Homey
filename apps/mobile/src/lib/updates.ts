import { type Lang, updateCheckDue } from '@homey/core';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { type InstallResult, type UpdateCheck, canInstallUpdates, checkEveryMs, checkForNewBuild, checkForUpdate, checksForNewBuild, downloadAndInstall, checkTimerMs } from '@/platform/update';

/**
 * One place that knows whether a newer version exists, shared by the card on Today and the About
 * screen. The phone app from the website asks `/api/update`; the browser app compares its own
 * script files with the ones the website serves now. The Google Play build asks nothing: Google
 * Play updates it.
 */
interface UpdateState {
  /** Last answer. Automatic checks only keep "available" or "current", never offline or an error. */
  check: UpdateCheck | null;
  /** The language the release note in `check` is in. */
  lang: Lang;
  /** The last answer came from the owner tapping "Check for a new version" (About shows offline/errors then). */
  manual: boolean;
  busy: 'check' | 'install' | null;
  failed: Extract<InstallResult, { ok: false }>['reason'] | null;
  /** Browser: the website now serves a newer build than the one running in this tab. */
  newBuild: boolean;
}

let state: UpdateState = { check: null, lang: 'en', manual: false, busy: null, failed: null, newBuild: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<UpdateState>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useUpdates(): UpdateState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

let lastCheckedAt: number | null = null;
let asking = false;

/** Ask now. `manual`: the owner tapped the button on About, so offline and errors are shown there. */
export async function checkNow(lang: Lang, manual = false): Promise<void> {
  if (state.busy || (asking && !manual)) return;
  asking = true;
  lastCheckedAt = Date.now();
  try {
    if (checksForNewBuild && (await checkForNewBuild())) set({ newBuild: true });
    if (!canInstallUpdates && !manual) return;
    if (manual) set({ busy: 'check' });
    const result = await checkForUpdate(lang);
    if (manual) set({ check: result, lang, manual: true, busy: null, failed: null });
    else if (result.state === 'available' || result.state === 'current') set({ check: result, lang, manual: false });
  } finally {
    asking = false;
    if (state.busy === 'check') set({ busy: null });
  }
}

/** Download, check the SHA-256 and open Android's installer. A failure stays on screen until the next try. */
export async function installUpdate(): Promise<void> {
  if (state.busy || state.check?.state !== 'available') return;
  set({ busy: 'install', failed: null });
  const result = await downloadAndInstall(state.check.manifest);
  set({ busy: null, failed: result.ok ? null : result.reason });
}

/** Checks by itself while the app is open: at start, when it comes back to the front, and on a timer. Silent. */
export function useUpdateWatch(lang: Lang): void {
  useEffect(() => {
    if (!canInstallUpdates && !checksForNewBuild) return;
    const tick = () => {
      if (updateCheckDue(lastCheckedAt, Date.now(), checkEveryMs)) void checkNow(lang).catch(() => undefined);
    };
    tick();
    const timer = setInterval(tick, checkTimerMs);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && tick());
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [lang]);

  // The release note was fetched in another language: fetch it again in the one now chosen.
  useEffect(() => {
    if (canInstallUpdates && state.check?.state === 'available' && state.lang !== lang) void checkNow(lang).catch(() => undefined);
  }, [lang]);
}
