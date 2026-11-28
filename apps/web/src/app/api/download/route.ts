import { type NextRequest, NextResponse } from 'next/server';

import { published } from '@/lib/releases';

/**
 * GET /api/download[?abi=arm64-v8a|armeabi-v7a] → straight to the newest published APK.
 * Without a hint the 32-bit file is sent: it installs on nearly every Android phone, old and new.
 */
export function GET(request: NextRequest) {
  const latest = published()[0];
  if (!latest || latest.apks.length === 0) return NextResponse.redirect(new URL('/', request.url), 302);
  const wanted = request.nextUrl.searchParams.get('abi');
  const pick = (abi: string) => latest.apks.find((a) => a.abi === abi);
  const apk = (wanted && pick(wanted)) || pick('universal') || pick('armeabi-v7a') || pick('arm64-v8a') || latest.apks[0];
  const response = NextResponse.redirect(apk.url, 302);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
