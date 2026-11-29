import { otaManifestResponse } from '@homey/core';

import { otaUpdateFor } from '@/lib/releases';

/**
 * Over-the-air updates of the phone app's JavaScript, in the Expo Updates protocol (version 1), as
 * expo-updates 58 asks for them (docs/06-distribution.md, "Updates over the air").
 *
 * Request headers the phone sends: expo-protocol-version: 1, expo-platform: android,
 * expo-runtime-version: <fingerprint of its native code>, expo-current-update-id (the update it runs).
 * Answers:
 *   200 multipart/mixed, one "manifest" part with its expo-signature header: the newest update for
 *       that runtime. The text and signature are the ones the release workflow made and stored in
 *       releases.json; this route holds no key and changes no byte of them.
 *   204 (expo-protocol-version: 1): no update, because the phone already runs it or nothing was
 *       published for its runtime (it then needs a new APK, which /api/update offers).
 *   400: not a request from the app.
 * Never cached (the answer depends on request headers, and the phone keeps its own HTTP cache).
 */
const RUNTIME = /^[A-Za-z0-9._-]{1,128}$/;

const base = {
  'expo-protocol-version': '1',
  'expo-sfv-version': '0',
  'cache-control': 'private, no-store, max-age=0',
};

const bad = (error: string) => Response.json({ error }, { status: 400, headers: { 'cache-control': 'no-store' } });

export function GET(request: Request) {
  const h = request.headers;
  if (h.get('expo-protocol-version') !== '1') return bad('expo-protocol-version must be 1');
  if (h.get('expo-platform') !== 'android') return bad('expo-platform must be android');
  const runtime = h.get('expo-runtime-version') ?? '';
  if (!RUNTIME.test(runtime)) return bad('expo-runtime-version is missing or invalid');

  const update = otaUpdateFor(runtime);
  const current = (h.get('expo-current-update-id') ?? '').toLowerCase();
  if (!update || current === update.id) return new Response(null, { status: 204, headers: base });

  const { body, contentType } = otaManifestResponse(update.manifest, update.signature, `homesty-${update.id}`);
  return new Response(body, { status: 200, headers: { ...base, 'content-type': contentType } });
}
