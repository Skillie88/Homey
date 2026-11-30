import { type NextRequest, NextResponse } from 'next/server';

import { published } from '@/lib/releases';

export const dynamic = 'force-dynamic';
/** A slow connection may need minutes for the whole file. */
export const maxDuration = 300;

/**
 * GET /download/homesty.apk[?abi=arm64-v8a|armeabi-v7a] → the newest published APK itself, sent
 * from this site. The file lives with the GitHub release; passing it through means the visitor's
 * browser starts the download where they are, instead of first opening another website.
 * Parts of a file can be asked for (Range), so an interrupted download can go on.
 * Without a hint the file for all phones is sent, as in /api/download.
 */
/** The only file name this address answers to (Download.tsx); any other name is not a file of ours. */
const FILE_NAME = 'homesty.apk';

export async function GET(request: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  if ((await params).file !== FILE_NAME) return new Response('Not found\n', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  const latest = published()[0];
  if (!latest || latest.apks.length === 0) return NextResponse.redirect(new URL('/', request.url), 302);
  const wanted = request.nextUrl.searchParams.get('abi');
  const pick = (abi: string) => latest.apks.find((a) => a.abi === abi);
  const apk = (wanted && pick(wanted)) || pick('universal') || pick('armeabi-v7a') || pick('arm64-v8a') || latest.apks[0];

  const range = request.headers.get('range');
  let upstream: Response;
  try {
    upstream = await fetch(apk.url, { headers: range ? { range } : {}, redirect: 'follow', cache: 'no-store' });
  } catch {
    // The file cannot be fetched from here right now: let the browser fetch it itself.
    return NextResponse.redirect(apk.url, 302);
  }
  if (!upstream.body || (upstream.status !== 200 && upstream.status !== 206)) return NextResponse.redirect(apk.url, 302);

  const headers = new Headers({
    'content-type': 'application/vnd.android.package-archive',
    'content-disposition': `attachment; filename="homesty-${latest.version}.apk"`,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  for (const name of ['content-length', 'content-range', 'etag', 'last-modified']) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
