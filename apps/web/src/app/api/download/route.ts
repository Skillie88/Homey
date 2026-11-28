import { type NextRequest, NextResponse } from 'next/server';

import { published } from '@/lib/releases';

/**
 * GET /api/download[?abi=arm64-v8a|armeabi-v7a] → straight to the newest published APK.
 * Without a hint the file for all phones is sent ("universal"). A browser on Android does not say
 * whether the phone is 32-bit or 64-bit, and the 32-bit file does not install on 64-bit-only phones.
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
