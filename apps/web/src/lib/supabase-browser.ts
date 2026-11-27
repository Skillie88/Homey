'use client';

import { type Session, type SupabaseClient, createClient } from '@supabase/supabase-js';
import { useEffect, useMemo, useState } from 'react';

export interface PublicCloudConfig {
  url: string;
  anonKey: string;
}

let cached: { key: string; client: SupabaseClient } | null = null;

function clientFor(config: PublicCloudConfig): SupabaseClient {
  const key = `${config.url}|${config.anonKey}`;
  if (!cached || cached.key !== key) cached = { key, client: createClient(config.url, config.anonKey) };
  return cached.client;
}

/** The visitor's Supabase session in the browser. `client` is null when Cloud is not configured. */
export function useCloudSession(config: PublicCloudConfig | null): { client: SupabaseClient | null; session: Session | null; loading: boolean } {
  const client = useMemo(() => (config ? clientFor(config) : null), [config]);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(!!config);

  useEffect(() => {
    if (!client) return;
    let active = true;
    void client.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = client.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [client]);

  return { client, session, loading };
}
