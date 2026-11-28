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
      // The demo app is shown inside a frame on our own demo page (and nowhere else).
      { source: '/demo-app', headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }] },
      { source: '/demo-app/:path*', headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }] },
    ];
  },
  async rewrites() {
    // public/demo-app is the app built for the browser (scripts/build-demo.mjs). Its files are served
    // as they are; every other address under it is a screen of the app and gets the app's page.
    return {
      beforeFiles: [],
      afterFiles: [
        { source: '/demo-app', destination: '/demo-app/index.html' },
        { source: '/demo-app/:path*', destination: '/demo-app/index.html' },
      ],
      fallback: [],
    };
  },
};

export default config;
