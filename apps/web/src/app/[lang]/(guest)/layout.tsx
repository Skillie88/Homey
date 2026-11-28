import type { ReactNode } from 'react';

import { Motion } from '@/components/Motion';

/** A guesthouse's own page: none of this website's menu around it. */
export default function GuestLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Motion />
    </>
  );
}
