'use client';

import { useEffect } from 'react';

import { type Lang, appUrl } from '@/config';
import { type PublicCloudConfig, useCloudSession } from '@/lib/supabase-browser';

/** Signed in: on to the app. Not signed in: to the sign-in page. */
export function OpenApp({ lang, text, cloud }: { lang: Lang; text: string; cloud: PublicCloudConfig | null }) {
  const { session, loading } = useCloudSession(cloud);
  useEffect(() => {
    if (loading) return;
    window.location.replace(session ? appUrl(lang) : `/${lang}/login`);
  }, [session, loading, lang]);
  return (
    <p className="muted" data-testid="opening-app">
      {text}
    </p>
  );
}
