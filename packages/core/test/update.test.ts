import { describe, expect, it } from 'vitest';
import { markWhatsNewSeen, otaManifestResponse, pickUpdate, postponeUpdate, updateCard, updateCheckDue, updateLaterUntil, whatsNewDue, whatsNewSeen } from '../src';
import { openNodeDb } from '../src/drivers/node';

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

describe('two kinds of update', () => {
  const rt = 'f'.repeat(40);
  it('offers the APK only when the latest release needs other native code than the phone has', () => {
    const sameNative = { ...response, latestRuntimeVersion: rt };
    // Same native code: the release comes over the air, no APK card.
    expect(pickUpdate(sameNative, 6, ['arm64-v8a'], 'en', rt)).toEqual({ state: 'current' });
    // Other native code, or a phone without over-the-air updates: the APK, as before.
    expect(pickUpdate(sameNative, 6, ['arm64-v8a'], 'en', 'e'.repeat(40)).state).toBe('available');
    expect(pickUpdate(sameNative, 6, ['arm64-v8a'], 'en', null).state).toBe('available');
    expect(pickUpdate({ ...response, latestRuntimeVersion: null }, 6, ['arm64-v8a'], 'en', rt).state).toBe('available');
  });

  it('serves the signed manifest byte for byte in one multipart part', () => {
    const manifest = '{"id":"x","extra":{"n":"\\u0dc1"}}';
    const sig = 'sig="abc+/=", keyid="main", alg="rsa-v1_5-sha256"';
    const { body, contentType } = otaManifestResponse(manifest, sig, 'homesty-1');
    expect(contentType).toBe('multipart/mixed; boundary=homesty-1');
    expect(body).toBe(`--homesty-1\r\ncontent-disposition: form-data; name="manifest"\r\ncontent-type: application/json; charset=utf-8\r\nexpo-signature: ${sig}\r\n\r\n${manifest}\r\n--homesty-1--\r\n`);
    expect(() => otaManifestResponse(manifest, 'sig="a"\r\nx: y', 'homesty-1')).toThrow();
    expect(() => otaManifestResponse(manifest, sig, 'bad boundary')).toThrow();
  });
});

describe('update notice on the Today screen', () => {
  const offer = { mandatory: false };

  it('shows a newer version until the owner taps "Later", and again from the next day', () => {
    expect(updateCard(null, null, '2026-11-29')).toBe('none');
    expect(updateCard(offer, null, '2026-11-29')).toBe('offer');
    // "Later" on the 29th stores the 30th: hidden for the rest of the day, back the next morning.
    expect(updateCard(offer, '2026-11-30', '2026-11-29')).toBe('none');
    expect(updateCard(offer, '2026-11-30', '2026-11-30')).toBe('offer');
    expect(updateCard(offer, '2026-11-30', '2026-12-04')).toBe('offer');
  });

  it('cannot be put off when the release is mandatory', () => {
    expect(updateCard({ mandatory: true }, null, '2026-11-29')).toBe('must');
    expect(updateCard({ mandatory: true }, '2026-11-30', '2026-11-29')).toBe('must');
  });

  it('stores "Later" per device until the next day', () => {
    const db = openNodeDb();
    db.migrate();
    expect(updateLaterUntil(db)).toBeNull();
    postponeUpdate(db, '2026-11-29');
    expect(updateLaterUntil(db)).toBe('2026-11-30');
    expect(updateCard(offer, updateLaterUntil(db), '2026-11-29')).toBe('none');
  });

  it('asks the website at start and then at most once a day', () => {
    const day = 24 * 60 * 60 * 1000;
    expect(updateCheckDue(null, 1_000)).toBe(true);
    expect(updateCheckDue(1_000, 1_000 + day - 1)).toBe(false);
    expect(updateCheckDue(1_000, 1_000 + day)).toBe(true);
    // A clock set back does not stop the checks for a day.
    expect(updateCheckDue(5 * day, 2 * day)).toBe(true);
    expect(updateCheckDue(1_000, 1_000 + 60_001, 60_000)).toBe(true);
  });
});

describe('"Updated to version X" after an update', () => {
  it('shows once for each new version, never on a fresh install', () => {
    // A new phone: nothing seen and not set up yet. The app records its own version, no note.
    expect(whatsNewDue(null, 3, false)).toBe(false);
    // Set up before this note existed (0.1.0 / 0.1.1), now updated: show it once.
    expect(whatsNewDue(null, 3, true)).toBe(true);
    expect(whatsNewDue(2, 3, true)).toBe(true);
    expect(whatsNewDue(3, 3, true)).toBe(false);
    expect(whatsNewDue(4, 3, true)).toBe(false);
  });

  it('remembers on the device that the note was seen', () => {
    const db = openNodeDb();
    db.migrate();
    expect(whatsNewSeen(db)).toBeNull();
    markWhatsNewSeen(db, 3);
    expect(whatsNewSeen(db)).toBe(3);
    expect(whatsNewDue(whatsNewSeen(db), 3, true)).toBe(false);
    expect(whatsNewDue(whatsNewSeen(db), 4, true)).toBe(true);
  });
});
