'use client';

import { useEffect } from 'react';

/**
 * Lets blocks marked with data-reveal rise into view once, when they scroll onto the screen.
 *
 * Nothing may stay hidden because of this:
 *  - the hidden start state only exists under html.js (set before first paint in the layout) and
 *    only for visitors who have not asked for reduced motion;
 *  - until this component is running (html.motion), the stylesheet shows every block by itself
 *    after a few seconds, so a script that loads late or not at all costs the visitor nothing;
 *  - blocks that arrive later (another page opened through a link on the site, without a full
 *    page load) are picked up as they are added.
 */
export function Motion() {
  useEffect(() => {
    const root = document.documentElement;
    const pending = () => Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]:not(.in)'));
    if (!('IntersectionObserver' in window) || !('MutationObserver' in window)) {
      pending().forEach((n) => n.classList.add('in'));
      return;
    }
    const seen = new WeakSet<Element>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add('in');
          io.unobserve(e.target);
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
    );
    const watch = () => {
      for (const node of pending()) {
        if (seen.has(node)) continue;
        seen.add(node);
        io.observe(node);
      }
    };
    watch();
    const added = new MutationObserver(watch);
    added.observe(document.body, { childList: true, subtree: true });
    root.classList.add('motion');
    return () => {
      io.disconnect();
      added.disconnect();
      root.classList.remove('motion');
    };
  }, []);
  return null;
}
