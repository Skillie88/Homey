import { type Lang, updateCheckDue } from '@homey/core';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import {
  type InstallResult,
  type OtaState,
  type UpdateCheck,
  type UpdateManifest,
  canInstallUpdates,
  checkEveryMs,
  checkForNewBuild,
  checkForUpdate,
  checksForNewBuild,
  downloadAndInstall,
  checkTimerMs,
  fetchOtaUpdate,
  otaEnabled,
  readOta,
  restartIntoNewest,
  restartIntoUpdate,
  watchOta,
} from '@/platform/update';

/**
 * One place that knows whether a newer version exists, shared by the card on Today, the About
 * screen and the screen for records saved by a newer version. The phone app from the website gets
 * new JavaScript over the air (expo-updates, `ota`) and asks `/api/update` for an APK when the
 * native code must change; the browser app compares its own script files with the ones the website
 * serves now. The Google Play build asks nothing: Google Play updates it.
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
  /** Phone: a newer version that came over the air ('ready' = downloaded, checked, waits for a restart). */
  ota: OtaState;
  /** The owner tapped to restart into it. */
  restarting: boolean;
}

let state: UpdateState = { check: null, lang: 'en', manual: false, busy: null, failed: null, newBuild: false, ota: readOta(), restarting: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<UpdateState>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

watchOta((ota) => set({ ota }));

export function useUpdates(): UpdateState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/**
 * The one answer to "is there a newer version, and how does it come?", for the card on Today and
 * for About alike: a new APK, a version that came over the air, or (browser) a newer build that a
 * reload brings. Null: nothing newer is known, so "You have the newest version" may be said.
 */
export type Offer = { how: 'apk'; manifest: UpdateManifest } | { how: 'ota'; ota: OtaState } | { how: 'reload' } | null;
export function offerOf(u: Pick<UpdateState, 'check' | 'ota' | 'newBuild'>): Offer {
  if (canInstallUpdates && u.check?.state === 'available') return { how: 'apk', manifest: u.check.manifest };
  if (u.ota.state === 'ready') return { how: 'ota', ota: u.ota };
  if (u.newBuild) return { how: 'reload' };
  return null;
}

let lastCheckedAt: number | null = null;
let asking = false;

/** Ask now. `manual`: the owner tapped the button on About, so offline and errors are shown there. */
export async function checkNow(lang: Lang, manual = false): Promise<void> {
  if (state.busy || (asking && !manual)) return;
  asking = true;
  // expo-updates itself asks at every start: the first automatic look leaves the over-the-air part to it.
  const atStart = lastCheckedAt === null && !manual;
  lastCheckedAt = Date.now();
  try {
    if (checksForNewBuild && (await checkForNewBuild())) set({ newBuild: true });
    if (!canInstallUpdates && !manual) return;
    if (manual) set({ busy: 'check' });
    // Over the air first (silent, in the background); then whether the native code needs a new APK.
    if (otaEnabled && !atStart) await fetchOtaUpdate();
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

/**
 * Restart into the version that came over the air: one tap on the card, the app is back within a
 * second, nothing to download or install. Never called without that tap.
 */
export async function restartNow(): Promise<void> {
  if (state.ota.state !== 'ready' || state.restarting) return;
  set({ restarting: true });
  try {
    await restartIntoUpdate();
  } catch {
    set({ restarting: false });
  }
}

/**
 * The records on this phone were saved by a newer version than the one running (for example after
 * an update over the air, the phone fell back to the version inside the APK). Get the newest version
 * and restart into it; the records are not touched. 'offline': no internet; 'none': nothing newer
 * for this phone (the APK from the website then has it).
 */
export async function getNewestAndRestart(): Promise<'offline' | 'none'> {
  if (!otaEnabled) return 'none';
  set({ restarting: true });
  const result = await restartIntoNewest();
  set({ restarting: false });
  return result;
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
