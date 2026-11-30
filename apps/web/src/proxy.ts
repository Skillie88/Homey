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
 * 3. A guesthouse's own address (<name>.<SITES_DOMAIN>) shows that guesthouse's page.
 */
/** Where guesthouses get their own address: <name>.homesty.app. Another domain can be set with SITES_DOMAIN. */
const SITES_DOMAIN = (process.env.SITES_DOMAIN ?? 'homesty.app').toLowerCase();
/** Names under that domain that are the website itself, never a guesthouse (keep in step with RESERVED_SLUGS in packages/core/src/sites.ts). */
const OWN_NAMES = new Set(['www', 'app', 'api', 'admin', 'demo', 'demo-app', 'stay', 'login', 'account', 'dashboard', 'legal', 'help', 'support', 'mail', 'homesty', 'en', 'si', 'ta']);

/** The guesthouse whose own address was asked for (palm-rest.homesty.app → palm-rest), or null on the main site. */
function guesthouse(request: NextRequest): string | null {
  const host = (request.headers.get('host') ?? '').toLowerCase().split(':')[0];
  if (!host.endsWith(`.${SITES_DOMAIN}`)) return null;
  const name = host.slice(0, -SITES_DOMAIN.length - 1);
  return /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/.test(name) && !OWN_NAMES.has(name) ? name : null;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const first = pathname.split('/')[1];

  // The app in the browser (/app, /app/calendar, …) is a page of its own: no language prefix, no policy of ours.
  // It only passes on the language it was opened in, so that its sign-in screen opens in that language too.
  if (first === 'app') return rememberAppLanguage(request);

  // On a guesthouse's own address every page is that guesthouse's page, in the visitor's language.
  const own = guesthouse(request);
  if (own) {
    const lang = LANGS.includes(first) ? first : preferred(request);
    const url = request.nextUrl.clone();
    url.pathname = `/${lang}/stay/${own}`;
    const { headers, csp } = secured(request);
    headers.set('x-lang', lang);
    const response = NextResponse.rewrite(url, { request: { headers } });
    response.headers.set('Content-Security-Policy', csp);
    return response;
  }

  if (!LANGS.includes(first)) {
    const url = request.nextUrl.clone();
    url.pathname = `/${preferred(request)}${pathname === '/' ? '' : pathname}`;
    return NextResponse.redirect(url);
  }

  const { headers, csp } = secured(request);
  // The language of the address, for pages that are not given it as a parameter (the 404 page).
  headers.set('x-lang', first);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', csp);
  // Remember the language the visitor is reading in, so "/" brings them back to it.
  if (request.cookies.get('lang')?.value !== first) {
    response.cookies.set('lang', first, { maxAge: YEAR, sameSite: 'lax', path: '/' });
  }
  return response;
}

/**
 * /app?lang=si: remember Sinhala for this browser. The app sends a visitor without a session to /login, and
 * the language of that page comes from this cookie when the address no longer carries ?lang= (after a move
 * to another screen of the app, say).
 */
function rememberAppLanguage(request: NextRequest): NextResponse {
  const response = NextResponse.next();
  const lang = request.nextUrl.searchParams.get('lang');
  if (lang && LANGS.includes(lang) && request.cookies.get('lang')?.value !== lang) {
    response.cookies.set('lang', lang, { maxAge: YEAR, sameSite: 'lax', path: '/' });
  }
  return response;
}

/** Request headers carrying a fresh nonce, and the Content-Security-Policy that goes with it. */
function secured(request: NextRequest): { headers: Headers; csp: string } {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const dev = process.env.NODE_ENV === 'development';
  const supabase = origin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    `style-src 'self' 'nonce-${nonce}'`,
    // Photos of a guesthouse's own website come from Supabase Storage (bucket "site-photos"), same origin as the API.
    `img-src 'self' data:${supabase ? ` ${supabase}` : ''}`,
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
  return { headers, csp };
}

export const config = {
  // Pages only: not the API, Next internals or static files (the files of the app in the browser under /app are among them; its pages only get the language cookie).
  matcher: ['/((?!api/|_next/|fonts/|demo-app|favicon.ico|robots.txt|sitemap.xml|.*\\.[a-zA-Z0-9]+$).*)'],
};
