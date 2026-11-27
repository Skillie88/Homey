import { describe, expect, it } from 'vitest';
import { pickUpdate } from '../src';

const sha = 'a'.repeat(64);
const response = {
  latestVersionCode: 7,
  latestVersion: '0.7.0',
  mandatory: false,
  notes: { en: 'Faster checkout', si: 'වේගවත් පිටවීම' },
  apks: [
    { abi: 'arm64-v8a', url: 'https://example.com/homey-0.7.0-arm64-v8a.apk', sha256: sha.toUpperCase(), size: 21_000_000 },
    { abi: 'armeabi-v7a', url: 'https://example.com/homey-0.7.0-armeabi-v7a.apk', sha256: 'b'.repeat(64), size: 19_000_000 },
  ],
};

describe('update manifest', () => {
  it('picks the APK for the phone and normalises the checksum', () => {
    const d = pickUpdate(response, 6, ['arm64-v8a', 'armeabi-v7a'], 'si');
    expect(d).toEqual({
      state: 'available',
      manifest: { latest: { versionName: '0.7.0', versionCode: 7 }, abi: 'arm64-v8a', url: response.apks[0].url, sha256: sha, size: 21_000_000, mandatory: false, notes: 'වේගවත් පිටවීම' },
    });
    const old = pickUpdate(response, 6, ['armeabi-v7a'], 'ta');
    expect(old.state === 'available' && [old.manifest.abi, old.manifest.notes]).toEqual(['armeabi-v7a', 'Faster checkout']);
  });

  it('is "current" when nothing newer exists, including the site placeholder answer', () => {
    expect(pickUpdate(response, 7, ['arm64-v8a'])).toEqual({ state: 'current' });
    expect(pickUpdate({ latestVersionCode: 0, latestVersion: '', mandatory: false, notes: {}, apks: [] }, 1, ['arm64-v8a'])).toEqual({ state: 'current' });
  });

  it('never offers a download from a malformed or unsafe manifest', () => {
    expect(pickUpdate(null, 1, ['arm64-v8a']).state).toBe('invalid');
    expect(pickUpdate({ latest: { versionCode: 9 } }, 1, ['arm64-v8a']).state).toBe('invalid');
    expect(pickUpdate(response, 6, ['x86_64'])).toEqual({ state: 'invalid', reason: 'no_apk_for_device' });
    const http = { ...response, apks: [{ ...response.apks[0], url: 'http://example.com/a.apk' }] };
    expect(pickUpdate(http, 6, ['arm64-v8a'])).toEqual({ state: 'invalid', reason: 'url' });
    const zero = { ...response, apks: [{ ...response.apks[0], sha256: '0'.repeat(64) }] };
    expect(pickUpdate(zero, 6, ['arm64-v8a'])).toEqual({ state: 'invalid', reason: 'sha256' });
  });
});
