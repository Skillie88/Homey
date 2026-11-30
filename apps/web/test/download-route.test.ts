import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET } from '@/app/download/[file]/route';
import { published } from '@/lib/releases';

const call = (file: string) => GET(new NextRequest(`http://localhost/download/${file}`), { params: Promise.resolve({ file }) });

describe('/download/<file> answers only to the documented name', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('any other name is not found, and nothing is fetched', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const name of ['evil.exe', 'homesty.apk.exe', 'anything', 'Homesty.APK', 'homesty-0.1.3.apk', '..%2Fsecret']) {
      const res = await call(name);
      expect(res.status, name).toBe(404);
      expect(res.headers.get('content-type')).toContain('text/plain');
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('homesty.apk is the newest APK', async () => {
    const latest = published()[0];
    if (!latest || latest.apks.length === 0) return expect((await call('homesty.apk')).status).toBe(302);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('APK', { status: 200, headers: { 'content-length': '3' } })));
    const res = await call('homesty.apk');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/vnd.android.package-archive');
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="homesty-${latest.version}.apk"`);
  });
});
