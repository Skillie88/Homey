import type { ReactNode } from 'react';

/** A template re-mounts on every navigation, so each screen of the signed-in area slides in like an app screen. */
export default function AppTemplate({ children }: { children: ReactNode }) {
  return <div className="screen">{children}</div>;
}
