import type { Metadata } from 'next';

import { site } from '@/config';

const IMAGE = { url: '/brand/homesty-share.png', width: 1200, height: 630, alt: site.name };

/**
 * What WhatsApp, Facebook and others show next to a link. A page that sets its own title passes
 * it here as well: these fields are not inherited piece by piece from the layout.
 */
export function shareMeta(title: string, description: string, path?: string): Pick<Metadata, 'openGraph' | 'twitter'> {
  return {
    openGraph: { type: 'website', siteName: site.name, title, description, images: [IMAGE], ...(path ? { url: path } : {}) },
    twitter: { card: 'summary_large_image', title, description, images: [IMAGE.url] },
  };
}
