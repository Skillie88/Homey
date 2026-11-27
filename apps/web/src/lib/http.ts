import { NextResponse } from 'next/server';

const NO_STORE = { 'Cache-Control': 'no-store' };

export function json(body: unknown, status = 200, headers: Record<string, string> = NO_STORE): NextResponse {
  return NextResponse.json(body, { status, headers });
}

/** Errors carry a stable machine code; details never include secrets or upstream response bodies. */
export function fail(status: number, code: string, message?: string): NextResponse {
  return json({ error: code, message: message ?? code }, status);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isUuid(x: unknown): x is string {
  return typeof x === 'string' && UUID.test(x);
}

/** Parse a small JSON body; null when it is missing, too large or not an object. */
export async function readJson(request: Request, maxBytes = 4096): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (text.length > maxBytes) return null;
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * State-changing routes are called from our own pages with a bearer token (not a cookie), so they
 * are not exposed to CSRF. As defence in depth, a browser request from another origin is refused.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // non-browser client (the mobile app)
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

/** Public base URL for redirects back from Stripe. */
export function baseUrl(request: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) return configured.replace(/\/+$/, '');
  return new URL(request.url).origin;
}
