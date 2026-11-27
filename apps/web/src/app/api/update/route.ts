import { NextResponse } from 'next/server';

import { updateFor } from '@/lib/releases';

/**
 * In-app update check: GET /api/update?versionCode=N
 * Response: { latestVersionCode, latestVersion, mandatory, notes: { en, si, ta }, apks: [{ abi, url, sha256, size }] }
 * The app compares latestVersionCode with its own, downloads the APK for its ABI and verifies the
 * SHA-256 before handing the file to the system installer.
 * Public and identical for everyone with the same versionCode, so it is cached at the CDN.
 */
export function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get('versionCode') ?? '0';
  if (!/^\d{1,9}$/.test(raw)) {
    return NextResponse.json({ error: 'invalid_version_code' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json(updateFor(Number(raw)), {
    headers: {
      'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
