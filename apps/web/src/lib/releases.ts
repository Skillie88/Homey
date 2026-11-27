import manifest from '../../releases.json';

/**
 * releases.json is the single source for the download page and the in-app update check.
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
 * Top level: packageName and signingCertSha256 (SHA-256 fingerprint of the release signing certificate).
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
}

export interface UpdateResponse {
  latestVersionCode: number;
  latestVersion: string;
  mandatory: boolean;
  notes: { en: string; si: string; ta: string };
  apks: ApkFile[];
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

/** Newest entry for the download page, including a placeholder so the page can say so. */
export function latestForDisplay(): Release | null {
  return all[0] ?? null;
}

/** Published (non-placeholder) releases, newest first. */
export function published(): Release[] {
  return all.filter((r) => !r.placeholder);
}

/** What an install with `versionCode` should be told. Never offers a placeholder or an unverifiable file. */
export function updateFor(versionCode: number): UpdateResponse {
  const releases = published();
  const latest = releases[0];
  if (!latest) return { latestVersionCode: 0, latestVersion: '', mandatory: false, notes: { en: '', si: '', ta: '' }, apks: [] };
  const newer = releases.filter((r) => r.versionCode > versionCode);
  const mandatory = newer.length > 0 && (newer.some((r) => r.mandatory) || versionCode < latest.minSupportedVersionCode);
  return { latestVersionCode: latest.versionCode, latestVersion: latest.version, mandatory, notes: latest.notes, apks: latest.apks };
}

export function formatBytes(n: number): string {
  if (n <= 0) return '—';
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
