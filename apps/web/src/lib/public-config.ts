import 'server-only';

import type { PublicCloudConfig } from './supabase-browser';

/**
 * Public Supabase settings, read on the server at request time and handed to client components as
 * props. (Reading them at request time means the site builds, and runs, without them.)
 */
/**
 * Is Google sign-in switched on in Supabase (Authentication → Sign In / Providers → Google)?
 * Asked from Supabase's public settings and remembered for five minutes, so the button appears by
 * itself once the provider is enabled, without a setting on this side.
 */
export async function googleSignInEnabled(): Promise<boolean> {
  const cloud = publicCloudConfig();
  if (!cloud) return false;
  try {
    const res = await fetch(`${cloud.url}/auth/v1/settings`, { headers: { apikey: cloud.anonKey }, next: { revalidate: 300 }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return false;
    const body = (await res.json()) as { external?: { google?: unknown } };
    return body.external?.google === true;
  } catch {
    return false;
  }
}

export function publicCloudConfig(): PublicCloudConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && anonKey ? { url: url.replace(/\/+$/, ''), anonKey } : null;
}
