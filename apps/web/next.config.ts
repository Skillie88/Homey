import type { NextConfig } from 'next';

/**
 * Headers that do not depend on the request. The Content-Security-Policy carries a per-request
 * nonce and is therefore set in src/proxy.ts.
 */
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
];

const config: NextConfig = {
  // @homey/core is shipped as TypeScript source inside the monorepo.
  transpilePackages: ['@homey/core'],
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      { source: '/fonts/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
      // The app in the browser: its page (and every screen address, which gets the same page) is
      // asked again on each load, so a new deployment is picked up by one reload. The script files
      // it names carry a hash of their contents and never change under the same name. The later
      // rule wins for the same header.
      { source: '/app', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
      { source: '/app/:path*', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
      { source: '/app/_expo/static/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
    ];
  },
  async redirects() {
    // The demo used to live at its own address.
    return [{ source: '/demo-app/:path*', destination: '/app?example=1', permanent: false }];
  },
  async rewrites() {
    // public/app is the app built for the browser (scripts/build-webapp.mjs). Its files are served
    // as they are; every other address under it is a screen of the app and gets the app's page.
    return {
      beforeFiles: [],
      afterFiles: [
        { source: '/app', destination: '/app/index.html' },
        { source: '/app/:path*', destination: '/app/index.html' },
      ],
      fallback: [],
    };
  },
};

export default config;
