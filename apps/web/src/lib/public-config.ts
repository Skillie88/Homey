import 'server-only';

import type { PublicCloudConfig } from './supabase-browser';

/**
 * Public Supabase settings, read on the server at request time and handed to client components as
 * props. (Reading them at request time means the site builds, and runs, without them.)
 */
export function publicCloudConfig(): PublicCloudConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && anonKey ? { url: url.replace(/\/+$/, ''), anonKey } : null;
}
