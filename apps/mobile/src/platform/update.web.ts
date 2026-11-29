import type { Lang } from '@homey/core';
import Constants from 'expo-constants';

import { flushDatabase } from '@/platform/database';

/**
 * Browser build: there is no APK to install. A new deployment of the website replaces the app's
 * files, and a tab that stays open keeps running the old ones until it is reloaded:
 * `checkForNewBuild` notices that, the owner taps "Refresh", and `reloadApp` saves and reloads.
 */
export interface UpdateManifest {
  latest: { versionName: string; versionCode: number };
  url: string;
  sha256: string;
  mandatory?: boolean;
  notes?: string;
}

export type UpdateCheck =
  | { state: 'current'; versionCode: number }
  | { state: 'available'; manifest: UpdateManifest }
  | { state: 'offline' }
  | { state: 'error'; message: string };

const extra = (Constants.expoConfig?.extra ?? {}) as { siteUrl?: string; versionCode?: number };
export const siteUrl = (extra.siteUrl ?? '').replace(/\/$/, '');
export const versionCode = Number(extra.versionCode ?? 0);
export const versionName = Constants.expoConfig?.version ?? '';
export const canInstallUpdates = false;
export const otaEnabled = false;
export const runtimeVersion: string | null = null;
export const releaseNotes: Partial<Record<Lang, string>> = {};

export async function checkForUpdate(_lang?: string): Promise<UpdateCheck> {
  return { state: 'current', versionCode };
}

export type InstallResult = { ok: true } | { ok: false; reason: 'download' | 'checksum' | 'installer'; detail?: string };

export async function downloadAndInstall(_manifest: UpdateManifest): Promise<InstallResult> {
  return { ok: false, reason: 'installer' };
}

/** Over-the-air updates are for the phone app; a browser tab gets a new build by `reloadApp`. */
export interface OtaState {
  state: 'idle' | 'downloading' | 'ready';
  version: string;
  versionCode: number;
  mandatory: boolean;
  notes: Partial<Record<Lang, string>>;
}
export const readOta = (): OtaState => ({ state: 'idle', version: '', versionCode: 0, mandatory: false, notes: {} });
export const watchOta = (_listener: (ota: OtaState) => void): (() => void) => () => undefined;
export async function fetchOtaUpdate(): Promise<'ready' | 'none' | 'offline'> {
  return 'none';
}
export async function restartIntoUpdate(): Promise<void> {}
export async function restartIntoNewest(): Promise<'offline' | 'none'> {
  return 'none';
}

/** One small file: asked at start, every time the tab comes back to the front, and every three hours. */
export const checkEveryMs = 0;
export const checkTimerMs = 3 * 60 * 60 * 1000;
export const checksForNewBuild = true;

/** The app's own script files: their names carry a hash of their contents, so a new build has new names. */
const SCRIPT = /\/_expo\/static\/js\/web\/[^"'\s?#]+\.js/g;

/**
 * True when the website now serves a different build than the one running in this tab: the
 * scripts named in a freshly fetched index.html are not all among the scripts this page loaded.
 * Offline, an error page or a development server (no such scripts) all answer false.
 */
export async function checkForNewBuild(): Promise<boolean> {
  const doc = globalThis.document;
  if (!doc) return false;
  const running = new Set<string>();
  let entry: string | null = null;
  for (const s of Array.from(doc.scripts)) {
    if (!s.src) continue;
    const path = new URL(s.src, globalThis.location.href).pathname;
    const own = path.match(SCRIPT)?.[0];
    if (!own) continue;
    running.add(own);
    if (own.includes('/entry-')) entry = path;
  }
  if (!entry) return false;
  // /app/_expo/static/js/web/entry-….js → /app/index.html (the same file the address /app is answered with)
  const index = `${entry.slice(0, entry.indexOf('_expo/'))}index.html`;
  try {
    const res = await fetch(index, { cache: 'no-store', headers: { accept: 'text/html' } });
    if (!res.ok) return false;
    const named = (await res.text()).match(SCRIPT) ?? [];
    return named.length > 0 && named.some((p) => !running.has(p));
  } catch {
    return false;
  }
}

/** Save what is still waiting for IndexedDB, then load the new build. */
export async function reloadApp(): Promise<void> {
  await flushDatabase().catch(() => undefined);
  globalThis.location.reload();
}
