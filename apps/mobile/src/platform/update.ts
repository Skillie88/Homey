import { type Lang, UPDATE_CHECK_EVERY_MS, type UpdateManifest, pickUpdate } from '@homey/core';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { File, Paths } from 'expo-file-system';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Updates from 'expo-updates';

import ownNotes from '../../release-notes.json';

/**
 * Updates of the app from our own website, two kinds with one card (docs/06-distribution.md):
 *
 * Over the air (most releases): new JavaScript for the native code this APK has. expo-updates asks
 * the website at every start without waiting for it, downloads a newer version in the background,
 * refuses it unless its signature and every file's SHA-256 check out, and runs it from the next
 * start; the card on Today offers it at once (`restartIntoUpdate`). Only in the website build made
 * with the update certificate (app.config.ts); never in the Google Play build.
 *
 * As an APK (a release that changes native code, or a phone without over-the-air updates):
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
/** This build takes new JavaScript over the air (website build with the update certificate). */
export const otaEnabled = canInstallUpdates && Updates.isEnabled;
/** Fingerprint of this APK's native code: only JavaScript built for exactly this one is accepted. */
export const runtimeVersion: string | null = otaEnabled ? Updates.runtimeVersion : null;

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
    const decision = pickUpdate(await res.json(), versionCode, Device.supportedCpuArchitectures ?? ['arm64-v8a', 'armeabi-v7a'], lang, runtimeVersion);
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

/** A version that came over the air and waits for a restart, with what the card shows about it. */
export interface OtaState {
  state: 'idle' | 'downloading' | 'ready';
  version: string;
  versionCode: number;
  mandatory: boolean;
  notes: Partial<Record<Lang, string>>;
}

const IDLE: OtaState = { state: 'idle', version: '', versionCode: 0, mandatory: false, notes: {} };

function otaFrom(c: Updates.UpdatesNativeStateMachineContext): OtaState {
  if (!otaEnabled) return IDLE;
  if (c.isUpdatePending && c.downloadedManifest) {
    // What the release workflow put in the signed manifest (apps/mobile/scripts/updates/cli.mjs).
    const h = ((c.downloadedManifest as { extra?: { homesty?: Partial<OtaState> } }).extra?.homesty ?? {}) as Partial<OtaState>;
    return { state: 'ready', version: String(h.version ?? ''), versionCode: Number(h.versionCode ?? 0), mandatory: h.mandatory === true, notes: h.notes ?? {} };
  }
  return c.isDownloading ? { ...IDLE, state: 'downloading' } : IDLE;
}

export function readOta(): OtaState {
  return otaFrom(Updates.latestContext);
}

/** Follows expo-updates' own state (the same source as its useUpdates hook). */
export function watchOta(listener: (ota: OtaState) => void): () => void {
  if (!otaEnabled) return () => undefined;
  const sub = Updates.addUpdatesStateChangeListener((e) => listener(otaFrom(e.context)));
  return () => sub.remove();
}

/**
 * Ask the website for a newer version for this phone and download it, in the background. The app
 * already does this at every start; this covers a phone that stays open for days, and the button
 * on About. Offline or an error: nothing changes, the app goes on with the version it has.
 */
export async function fetchOtaUpdate(): Promise<'ready' | 'none' | 'offline'> {
  if (!otaEnabled) return 'none';
  try {
    if (Updates.latestContext.isUpdatePending) return 'ready';
    const check = await Updates.checkForUpdateAsync();
    if (!check.isAvailable) return 'none';
    const fetched = await Updates.fetchUpdateAsync();
    return fetched.isNew ? 'ready' : 'none';
  } catch {
    return 'offline';
  }
}

/**
 * Restart into the newest version on the phone. Only ever called by a tap of the owner, never by
 * itself: nothing that is being typed can be lost. The records are in the database on the phone and
 * are not touched by an update.
 */
export async function restartIntoUpdate(): Promise<void> {
  if (otaEnabled) await Updates.reloadAsync();
}

/**
 * For records saved by a newer version than the one running: when the website has a newer version
 * for this phone, make sure it is on the phone (download it, or find it already there) and restart
 * into the newest complete version. Only after a tap. 'offline': no internet or the download broke
 * off; 'none': nothing newer for this phone.
 */
export async function restartIntoNewest(): Promise<'offline' | 'none'> {
  if (!otaEnabled) return 'none';
  try {
    if (!Updates.latestContext.isUpdatePending) {
      const check = await Updates.checkForUpdateAsync();
      if (!check.isAvailable) return 'none';
      // Downloads it, or finds it complete on the phone already (then `isNew` is false).
      await Updates.fetchUpdateAsync();
    }
  } catch {
    return 'offline';
  }
  try {
    await Updates.reloadAsync();
  } catch {
    return 'none';
  }
  return 'none';
}

/** Only the browser build is replaced under a running page; the phone app is updated as a whole (above). */
export const checksForNewBuild = false;
export async function checkForNewBuild(): Promise<boolean> {
  return false;
}
export async function reloadApp(): Promise<void> {}
