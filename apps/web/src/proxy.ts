import { type NextRequest, NextResponse } from 'next/server';

const LANGS = ['en', 'si', 'ta'];
const DEFAULT = 'en';
const YEAR = 60 * 60 * 24 * 365;

function preferred(request: NextRequest): string {
  const cookie = request.cookies.get('lang')?.value;
  if (cookie && LANGS.includes(cookie)) return cookie;
  const header = request.headers.get('accept-language') ?? '';
  for (const part of header.split(',')) {
    const code = part.trim().slice(0, 2).toLowerCase();
    if (LANGS.includes(code)) return code;
  }
  return DEFAULT;
}

function origin(url: string | undefined): string | null {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
}

/**
 * 1. Language: /download → /en/download (cookie, then Accept-Language, then English).
 * 2. Content-Security-Policy with a fresh nonce per request: no 'unsafe-inline' for scripts or styles.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const first = pathname.split('/')[1];

  if (!LANGS.includes(first)) {
    const url = request.nextUrl.clone();
    url.pathname = `/${preferred(request)}${pathname === '/' ? '' : pathname}`;
    return NextResponse.redirect(url);
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const dev = process.env.NODE_ENV === 'development';
  const supabase = origin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self'${supabase ? ` ${supabase}` : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');

  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  // Remember the language the visitor is reading in, so "/" brings them back to it.
  if (request.cookies.get('lang')?.value !== first) {
    response.cookies.set('lang', first, { maxAge: YEAR, sameSite: 'lax', path: '/' });
  }
  return response;
}

export const config = {
  // Pages only: not the API, Next internals, static files or the demo app (its own little site under /demo-app).
  matcher: ['/((?!api/|_next/|fonts/|demo-app|favicon.ico|robots.txt|sitemap.xml|.*\\.[a-zA-Z0-9]+$).*)'],
};
