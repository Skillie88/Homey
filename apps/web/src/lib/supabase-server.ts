import 'server-only';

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

export interface SubscriptionRow {
  property_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  plan: string | null;
  status: string | null;
  current_period_end: string | null;
  updated_at?: string;
}

export async function getSubscription(env: CloudEnv, propertyId: string): Promise<SubscriptionRow | null> {
  const rows = await service<SubscriptionRow[]>(env, `subscriptions?select=*&property_id=eq.${encodeURIComponent(propertyId)}&limit=1`);
  return rows?.[0] ?? null;
}

export async function getSubscriptionByStripeId(env: CloudEnv, subscriptionId: string): Promise<SubscriptionRow | null> {
  const rows = await service<SubscriptionRow[]>(env, `subscriptions?select=*&stripe_subscription_id=eq.${encodeURIComponent(subscriptionId)}&limit=1`);
  return rows?.[0] ?? null;
}

/** Insert or replace the subscription row of a property (one row per property). */
export async function upsertSubscription(env: CloudEnv, row: SubscriptionRow): Promise<void> {
  await service(env, 'subscriptions?on_conflict=property_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ ...row, updated_at: new Date().toISOString() }),
  });
}
