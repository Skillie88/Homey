'use client';

import { useEffect } from 'react';

/**
 * Lets blocks marked with data-reveal rise into view once, when they scroll onto the screen.
 * The hidden start state only exists under html.js (set before first paint in the layout) and
 * only for visitors who have not asked for reduced motion, so nothing is ever hidden without it.
 */
export function Motion() {
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));
    if (!('IntersectionObserver' in window)) return nodes.forEach((n) => n.classList.add('in'));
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
    nodes.forEach((n) => io.observe(n));
    return () => io.disconnect();
  }, []);
  return null;
}
