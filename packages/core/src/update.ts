/**
 * Contract between the website's `GET /api/update` and the app's updater, in one tested place.
 * The site answers with every APK of the latest release; the app picks the one for its CPU type.
 */

export interface UpdateResponse {
  latestVersionCode: number;
  latestVersion: string;
  mandatory: boolean;
  notes: Partial<Record<'en' | 'si' | 'ta', string>>;
  apks: Array<{ abi: string; url: string; sha256: string; size: number }>;
  /** Runtime version (native fingerprint) of the latest release; null before over-the-air updates. */
  latestRuntimeVersion?: string | null;
}

export interface UpdateManifest {
  latest: { versionName: string; versionCode: number };
  abi: string;
  url: string;
  /** Lower-case hex SHA-256 the downloaded file must match before it is handed to the installer. */
  sha256: string;
  size: number;
  mandatory: boolean;
  notes: string;
}

export type UpdateDecision = { state: 'current' } | { state: 'available'; manifest: UpdateManifest } | { state: 'invalid'; reason: string };

/**
 * Decide whether there is an update for this phone.
 * `abis` is the phone's supported CPU types in order of preference (e.g. ['arm64-v8a', 'armeabi-v7a']).
 * `runtimeVersion`: the phone's, when it takes updates over the air; a release for the same native
 * code then comes that way and the APK is not offered.
 * Anything malformed is "invalid", never "available": a broken manifest must not trigger a download.
 */
export function pickUpdate(body: unknown, currentVersionCode: number, abis: string[], lang: 'en' | 'si' | 'ta' = 'en', runtimeVersion: string | null = null): UpdateDecision {
  const r = body as Partial<UpdateResponse> | null;
  if (!r || typeof r !== 'object' || !Number.isInteger(r.latestVersionCode) || !Array.isArray(r.apks)) return { state: 'invalid', reason: 'shape' };
  const latest = r.latestVersionCode as number;
  if (latest <= currentVersionCode) return { state: 'current' };
  // The latest release fits this phone's native code: it arrives over the air, no APK needed.
  if (runtimeVersion && r.latestRuntimeVersion === runtimeVersion) return { state: 'current' };
  const apk = abis.map((abi) => r.apks!.find((a) => a?.abi === abi)).find(Boolean);
  if (!apk) return { state: 'invalid', reason: 'no_apk_for_device' };
  if (typeof apk.url !== 'string' || !/^https:\/\/[^\s]+$/.test(apk.url)) return { state: 'invalid', reason: 'url' };
  if (typeof apk.sha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(apk.sha256) || /^0+$/.test(apk.sha256)) return { state: 'invalid', reason: 'sha256' };
  return {
    state: 'available',
    manifest: {
      latest: { versionName: String(r.latestVersion ?? ''), versionCode: latest },
      abi: apk.abi,
      url: apk.url,
      sha256: apk.sha256.toLowerCase(),
      size: Number(apk.size) || 0,
      mandatory: r.mandatory === true,
      notes: r.notes?.[lang] ?? r.notes?.en ?? '',
    },
  };
}

/** How often the app asks the website for a newer version while it stays open. */
export const UPDATE_CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

/** True at start (nothing checked yet), once `everyMs` has passed, or when the clock was set back. */
export function updateCheckDue(lastCheckedAt: number | null, now: number, everyMs = UPDATE_CHECK_EVERY_MS): boolean {
  return lastCheckedAt === null || now < lastCheckedAt || now - lastCheckedAt >= everyMs;
}

/**
 * What the Today screen shows about a newer version: nothing, the card with "Later", or the card
 * without "Later" (a mandatory release). `laterUntil` is the first day the card is back after the
 * owner tapped "Later" (YYYY-MM-DD, see `postponeUpdate`); `today` is the business date.
 */
export function updateCard(offer: { mandatory: boolean } | null, laterUntil: string | null, today: string): 'none' | 'offer' | 'must' {
  if (!offer) return 'none';
  if (offer.mandatory) return 'must';
  return laterUntil !== null && today < laterUntil ? 'none' : 'offer';
}

/**
 * Whether to show "Updated to version X" once. `seen` is the version whose note this device has
 * shown (or that it was first opened with). Nothing recorded on a phone that is already set up
 * means it ran a version from before this note: it has been updated, so the note is shown.
 */
export function whatsNewDue(seen: number | null, current: number, setUp: boolean): boolean {
  return seen === null ? setUp : seen < current;
}

/**
 * The manifest endpoint's answer when there is an update (Expo Updates protocol v1): multipart/mixed
 * with one "manifest" part that carries its `expo-signature`. `manifest` and `signature` are stored
 * exactly as the release workflow signed them; nothing here may change a byte of `manifest`.
 * Used by the website (apps/web/src/app/api/updates/manifest) and its tests.
 */
export function otaManifestResponse(manifest: string, signature: string, boundary: string): { body: string; contentType: string } {
  if (!/^[A-Za-z0-9'()+_,.:=?-]{1,70}$/.test(boundary)) throw new Error('invalid multipart boundary');
  if (/[\r\n]/.test(signature)) throw new Error('signature must be one header line');
  const body = [
    `--${boundary}`,
    'content-disposition: form-data; name="manifest"',
    'content-type: application/json; charset=utf-8',
    `expo-signature: ${signature}`,
    '',
    manifest,
    `--${boundary}--`,
    '',
  ].join('\r\n');
  return { body, contentType: `multipart/mixed; boundary=${boundary}` };
}
