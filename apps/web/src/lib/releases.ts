import manifest from '../../releases.json';

/**
 * releases.json is the single source for the download button, the checksum list and the in-app update check.
 * CI appends a release (newest first or last, order does not matter) after building and signing
 * the APKs. Format per release:
 *   versionCode              integer, strictly increasing (android.versionCode)
 *   version                  display version, e.g. "0.2.0"
 *   date                     YYYY-MM-DD
 *   mandatory                true = every older install is told it must update
 *   minSupportedVersionCode  installs below this are told it must update
 *   notes                    { en, si, ta } one or two plain sentences
 *   apks[]                   { abi, url, sha256 (64 hex, of the exact file), size (bytes) }
 *   placeholder              true = example entry; never offered to the app, flagged on the site
 *   runtimeVersion           the native code this release's JavaScript fits (fingerprint); absent before 0.1.4
 *   update                   the over-the-air update of this release: { id, createdAt, manifest, signature }.
 *                            `manifest` is the exact signed text the phone receives, `signature` its
 *                            expo-signature header. Kept for the newest release of each runtime only.
 * Top level: packageName, signingCertSha256 (SHA-256 fingerprint of the release signing certificate)
 * and updateCertificate (PEM of the certificate the app checks update signatures with, made from the same key).
 */
export type Abi = 'arm64-v8a' | 'armeabi-v7a' | 'x86_64' | 'universal';

export interface ApkFile {
  abi: Abi;
  url: string;
  sha256: string;
  size: number;
}

export interface Release {
  placeholder?: boolean;
  versionCode: number;
  version: string;
  date: string;
  mandatory: boolean;
  minSupportedVersionCode: number;
  notes: { en: string; si: string; ta: string };
  apks: ApkFile[];
  runtimeVersion?: string;
  update?: OtaUpdate;
}

/** An over-the-air update as published by the release workflow (apps/mobile/scripts/updates). */
export interface OtaUpdate {
  id: string;
  createdAt: string;
  manifest: string;
  signature: string;
}

export interface UpdateResponse {
  latestVersionCode: number;
  latestVersion: string;
  mandatory: boolean;
  notes: { en: string; si: string; ta: string };
  apks: ApkFile[];
  /** Runtime version of the latest release: a phone on the same one gets it over the air, not as an APK. */
  latestRuntimeVersion: string | null;
}

const SHA256 = /^[0-9a-f]{64}$/;

function valid(r: Release): boolean {
  return (
    Number.isInteger(r.versionCode) &&
    r.versionCode > 0 &&
    typeof r.version === 'string' &&
    Array.isArray(r.apks) &&
    r.apks.every((a) => typeof a.url === 'string' && a.url.startsWith('https://') && SHA256.test(a.sha256) && Number.isInteger(a.size) && a.size >= 0)
  );
}

const all = (manifest.releases as Release[]).filter(valid).sort((a, b) => b.versionCode - a.versionCode);

export const packageName: string = manifest.packageName;
export const signingCertSha256: string | null = manifest.signingCertSha256;
export const updateCertificate: string | null = (manifest as { updateCertificate?: string }).updateCertificate ?? null;

/** Published (non-placeholder) releases, newest first. */
export function published(): Release[] {
  return all.filter((r) => !r.placeholder);
}

/** What an install with `versionCode` should be told. Never offers a placeholder or an unverifiable file. */
export function updateFor(versionCode: number): UpdateResponse {
  const releases = published();
  const latest = releases[0];
  if (!latest) return { latestVersionCode: 0, latestVersion: '', mandatory: false, notes: { en: '', si: '', ta: '' }, apks: [], latestRuntimeVersion: null };
  const newer = releases.filter((r) => r.versionCode > versionCode);
  const mandatory = newer.length > 0 && (newer.some((r) => r.mandatory) || versionCode < latest.minSupportedVersionCode);
  return { latestVersionCode: latest.versionCode, latestVersion: latest.version, mandatory, notes: latest.notes, apks: latest.apks, latestRuntimeVersion: latest.runtimeVersion ?? null };
}

const UPDATE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The over-the-air update a phone on `runtimeVersion` should run: the one of the newest release
 * built for exactly that native code. A phone on an older runtime gets the newest update that still
 * fits it (and the APK card for the rest); an unknown runtime gets nothing.
 */
export function otaUpdateFor(runtimeVersion: string): OtaUpdate | null {
  for (const r of published()) {
    if (r.runtimeVersion !== runtimeVersion) continue;
    const u = r.update;
    if (u && UPDATE_ID.test(u.id) && typeof u.manifest === 'string' && typeof u.signature === 'string' && u.signature.includes('sig=')) return u;
    // The newest release for this runtime has no usable update: never fall back to an older one.
    return null;
  }
  return null;
}
