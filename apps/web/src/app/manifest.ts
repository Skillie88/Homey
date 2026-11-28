import type { MetadataRoute } from 'next';

import { site } from '@/config';

/** What a phone uses when the site is added to the home screen, and what search engines read for the name and icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: site.name,
    short_name: site.name,
    description: 'Simple bookkeeping for guesthouses and homestays in Sri Lanka.',
    start_url: '/',
    display: 'standalone',
    background_color: '#f6f8f6',
    theme_color: '#0f766e',
    icons: [
      { src: '/brand/homesty-icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/homesty-icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/brand/homesty-icon-1024.png', sizes: '1024x1024', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
