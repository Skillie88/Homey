import { licencePublicKey } from '@homey/core';
import { NextResponse } from 'next/server';

/** The Ed25519 public key that licence tokens are verified with (also compiled into the app). */
export function GET() {
  const key = process.env.LICENCE_SIGNING_KEY;
  if (!key) return NextResponse.json({ error: 'not_configured' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  try {
    return NextResponse.json({ algorithm: 'ed25519', publicKeyHex: licencePublicKey(key) }, { headers: { 'Cache-Control': 'public, max-age=3600' } });
  } catch {
    return NextResponse.json({ error: 'not_configured' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
