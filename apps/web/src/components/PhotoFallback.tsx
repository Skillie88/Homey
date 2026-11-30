'use client';

import { useEffect } from 'react';

/**
 * A guesthouse photo that cannot be loaded (removed from the store, a broken file) is hidden with
 * its frame, instead of showing the browser's broken-image sign. The big photo at the top leaves
 * the plain heading, a room its text, and a gallery without any photo left goes as a whole.
 * Photos that failed before this ran are found by looking at them; later ones by their error event.
 */
export function PhotoFallback() {
  useEffect(() => {
    const hide = (img: HTMLImageElement) => {
      const frame = img.closest<HTMLElement>('figure, .gs-hero-art, .gs-room-art');
      if (!frame || frame.hidden) return;
      frame.hidden = true;
      img.closest('.gs-hero')?.classList.add('gs-hero--plain');
      img.closest('.gs-room')?.classList.add('gs-room--plain');
      const gallery = frame.closest('.gs-gallery');
      if (gallery && !gallery.querySelector('figure:not([hidden])')) gallery.closest('section')?.setAttribute('hidden', '');
    };
    const broken = (img: HTMLImageElement) => img.complete && img.naturalWidth === 0;
    for (const img of Array.from(document.querySelectorAll<HTMLImageElement>('img[data-photo]'))) if (broken(img)) hide(img);
    const onError = (e: Event) => {
      if (e.target instanceof HTMLImageElement && e.target.hasAttribute('data-photo')) hide(e.target);
    };
    // Error events do not bubble; caught on the way down instead.
    document.addEventListener('error', onError, true);
    return () => document.removeEventListener('error', onError, true);
  }, []);
  return null;
}
