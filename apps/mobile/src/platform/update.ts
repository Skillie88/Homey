import { type Lang, UPDATE_CHECK_EVERY_MS, type UpdateManifest, pickUpdate } from '@homey/core';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';

import ownNotes from '../../release-notes.json';

/**
 * In-app update for an APK distributed from our own website.
 * 1. ask the site which version is current, 2. download the APK, 3. verify its SHA-256 against the
 * manifest, 4. only then hand it to Android's package installer. Android itself additionally checks
 * that the APK is signed with the same key as the installed app.
 */
export type UpdateCheck =
  | { state: 'current'; versionCode: number }
  | { state: 'available'; manifest: UpdateManifest }
  | { state: 'offline' }
  | { state: 'error'; message: string };

const extra = (Constants.expoConfig?.extra ?? {}) as { siteUrl?: string; versionCode?: number; store?: string };
export const siteUrl = (extra.siteUrl ?? '').replace(/\/$/, '');
export const versionCode = Number(extra.versionCode ?? 0);
export const versionName = Constants.expoConfig?.version ?? '';
/** The website build updates itself; the Google Play build is updated by Google Play. */
export const canInstallUpdates = extra.store !== 'play';

/** What is new in this build, in en/si/ta: the release note it was tagged with (for "Updated to version X"). */
export const releaseNotes: Partial<Record<Lang, string>> = { en: ownNotes.en, si: ownNotes.si, ta: ownNotes.ta };

const FLAG_GRANT_READ_URI_PERMISSION = 1;
const FLAG_ACTIVITY_NEW_TASK = 0x10000000;

export type { UpdateManifest };

/** Ask the site for the latest release and pick the APK for this phone's CPU type. */
export async function checkForUpdate(lang: Lang = 'en', timeoutMs = 8000): Promise<UpdateCheck> {
  if (!siteUrl) return { state: 'error', message: 'No update address configured' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${siteUrl}/api/update?versionCode=${versionCode}`, { signal: controller.signal, headers: { accept: 'application/json' } });
    if (!res.ok) return { state: 'error', message: `HTTP ${res.status}` };
    const decision = pickUpdate(await res.json(), versionCode, Device.supportedCpuArchitectures ?? ['arm64-v8a', 'armeabi-v7a'], lang);
    if (decision.state === 'available') return decision;
    if (decision.state === 'current') return { state: 'current', versionCode };
    return { state: 'error', message: `Unexpected answer from the update server (${decision.reason})` };
  } catch {
    // No connection (or a timeout): the app works offline, so this is not an error to shout about.
    return { state: 'offline' };
  } finally {
    clearTimeout(timer);
  }
}

export type InstallResult = { ok: true } | { ok: false; reason: 'download' | 'checksum' | 'installer'; detail?: string };

/** Download, verify the checksum, then open the system installer. Nothing is installed if the hash differs. */
export async function downloadAndInstall(manifest: UpdateManifest): Promise<InstallResult> {
  const target = new File(Paths.cache, `homey-${manifest.latest.versionCode}.apk`);
  try {
    if (target.exists) target.delete();
    await File.downloadFileAsync(manifest.url, target);
  } catch (e) {
    return { ok: false, reason: 'download', detail: e instanceof Error ? e.message : String(e) };
  }
  let digest: string;
  try {
    digest = (await target.digest('SHA-256')).toLowerCase();
  } catch (e) {
    return { ok: false, reason: 'checksum', detail: e instanceof Error ? e.message : String(e) };
  }
  if (digest !== manifest.sha256.toLowerCase()) {
    try {
      target.delete();
    } catch {
      /* nothing to clean up */
    }
    return { ok: false, reason: 'checksum', detail: digest };
  }
  try {
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: target.contentUri,
      type: 'application/vnd.android.package-archive',
      flags: FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK,
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'installer', detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Asked at start, then at most once a day: on coming back to the front, and on an hourly look while open. */
export const checkEveryMs = UPDATE_CHECK_EVERY_MS;
export const checkTimerMs = 60 * 60 * 1000;

/** Only the browser build is replaced under a running page; the phone app is updated as a whole (above). */
export const checksForNewBuild = false;
export async function checkForNewBuild(): Promise<boolean> {
  return false;
}
export async function reloadApp(): Promise<void> {}
