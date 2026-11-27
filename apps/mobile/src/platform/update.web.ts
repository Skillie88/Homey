import Constants from 'expo-constants';

/** Web preview: there is nothing to install, the page is always the deployed version. */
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

export async function checkForUpdate(_lang?: string): Promise<UpdateCheck> {
  return { state: 'current', versionCode };
}

export type InstallResult = { ok: true } | { ok: false; reason: 'download' | 'checksum' | 'installer'; detail?: string };

export async function downloadAndInstall(_manifest: UpdateManifest): Promise<InstallResult> {
  return { ok: false, reason: 'installer' };
}
