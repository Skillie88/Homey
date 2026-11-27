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
 * Anything malformed is "invalid", never "available": a broken manifest must not trigger a download.
 */
export function pickUpdate(body: unknown, currentVersionCode: number, abis: string[], lang: 'en' | 'si' | 'ta' = 'en'): UpdateDecision {
  const r = body as Partial<UpdateResponse> | null;
  if (!r || typeof r !== 'object' || !Number.isInteger(r.latestVersionCode) || !Array.isArray(r.apks)) return { state: 'invalid', reason: 'shape' };
  const latest = r.latestVersionCode as number;
  if (latest <= currentVersionCode) return { state: 'current' };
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
