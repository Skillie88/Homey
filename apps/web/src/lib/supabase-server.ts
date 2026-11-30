import 'server-only';

import type { BillingStore, SubscriptionRow } from '@/lib/billing';

/**
 * Server-side access to Supabase over plain REST (no SDK needed in route handlers).
 *  - the caller's identity is established with THEIR access token (Bearer) against Supabase Auth;
 *  - privileged reads/writes (subscriptions) use the service role key, which exists only here.
 */
export interface CloudEnv {
  url: string;
  anonKey: string;
  serviceKey: string;
}

export function cloudEnv(): CloudEnv | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  // New projects have a "secret key" (sb_secret_…); older ones a service_role JWT. Either works here.
  const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey || !serviceKey) return null;
  return { url: url.replace(/\/+$/, ''), anonKey, serviceKey };
}

export function bearer(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]{20,4096})$/.exec(header);
  return match ? match[1] : null;
}

export interface CloudUser {
  id: string;
  email: string | null;
}

/** Who is calling? Null when the token is missing, expired or not ours. */
export async function userFromToken(env: CloudEnv, token: string): Promise<CloudUser | null> {
  const res = await fetch(`${env.url}/auth/v1/user`, { headers: { apikey: env.anonKey, Authorization: `Bearer ${token}` }, cache: 'no-store' });
  if (!res.ok) return null;
  const body = (await res.json()) as { id?: unknown; email?: unknown };
  return typeof body.id === 'string' ? { id: body.id, email: typeof body.email === 'string' ? body.email : null } : null;
}

/** One PostgREST call with the secret key. Only for server code; never reaches a browser. */
export async function service<T>(env: CloudEnv, path: string, init: RequestInit = {}): Promise<T | null> {
  const res = await fetch(`${env.url}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: env.serviceKey, Authorization: `Bearer ${env.serviceKey}`, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Supabase REST ${res.status}`);
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : null;
}

export type Role = 'owner' | 'manager' | 'staff';

/** The caller's role in a property, or null when they are not a member. */
export async function memberRole(env: CloudEnv, propertyId: string, userId: string): Promise<Role | null> {
  const q = `property_members?select=role&property_id=eq.${encodeURIComponent(propertyId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`;
  const rows = await service<Array<{ role: Role }>>(env, q);
  return rows?.[0]?.role ?? null;
}

export type { SubscriptionRow };

export async function getSubscription(env: CloudEnv, propertyId: string): Promise<SubscriptionRow | null> {
  const rows = await service<SubscriptionRow[]>(env, `subscriptions?select=*&property_id=eq.${encodeURIComponent(propertyId)}&limit=1`);
  return rows?.[0] ?? null;
}

export async function getSubscriptionByStripeId(env: CloudEnv, subscriptionId: string): Promise<SubscriptionRow | null> {
  const rows = await service<SubscriptionRow[]>(env, `subscriptions?select=*&stripe_subscription_id=eq.${encodeURIComponent(subscriptionId)}&limit=1`);
  return rows?.[0] ?? null;
}

/**
 * The `subscriptions` table as the webhook sees it (secret key). A write lands only while the row is
 * still the one that was read: insert skips an existing row, replace filters on the `updated_at` it
 * read, and PostgREST answers with the rows it changed (none: somebody else wrote first).
 */
export function subscriptionStore(env: CloudEnv): BillingStore {
  const stamped = (row: SubscriptionRow) => JSON.stringify({ ...row, updated_at: new Date().toISOString() });
  return {
    byProperty: (propertyId) => getSubscription(env, propertyId),
    byStripeId: (subscriptionId) => getSubscriptionByStripeId(env, subscriptionId),
    insert: async (row) => {
      const written = await service<SubscriptionRow[]>(env, 'subscriptions?on_conflict=property_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
        body: stamped(row),
      });
      return (written?.length ?? 0) > 0;
    },
    replace: async (current, row) => {
      if (!current.updated_at) return false;
      const where = `property_id=eq.${encodeURIComponent(current.property_id)}&updated_at=eq.${encodeURIComponent(current.updated_at)}`;
      const written = await service<SubscriptionRow[]>(env, `subscriptions?${where}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: stamped(row),
      });
      return (written?.length ?? 0) > 0;
    },
  };
}
