/**
 * "Delete my data" (owner only).
 *
 * 1. Calls delete_my_data() with the owner's own login: the database checks that the caller is the
 *    owner, records the request, and removes every row of the property (see 0004_sync.sql).
 * 2. Removes the property's backup files from Storage with the service key: those the rows name,
 *    then anything else left in backups/<property_id>/ (a file whose row was never written).
 * 3. Removes the photos of the property's website (bucket "site-photos", folder <property_id>/).
 *    The website itself is already gone: a trigger on the deletion request deletes it (0008_sites.sql).
 *
 * The data on the owner's phone is not touched; the Stripe subscription is cancelled separately on
 * the website (billing records are kept as the law requires).
 */
import { bearer, env, json as plain, rest, RestError } from '../_shared/http.ts';

/**
 * The website's account page and the app in the browser call this from a web page, so the browser
 * first asks whether that is allowed. Access is by the caller's own login token, never by cookie.
 */
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200): Response => {
  const res = plain(body, status);
  for (const [name, value] of Object.entries(CORS)) res.headers.set(name, value);
  return res;
};

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const token = bearer(req);
  if (!token) return json({ error: 'not_authenticated' }, 401);
  let propertyId = '';
  try {
    propertyId = String(((await req.json()) as { property_id?: unknown }).property_id ?? '');
  } catch {
    /* handled below */
  }
  if (!/^[0-9a-f-]{36}$/.test(propertyId)) return json({ error: 'invalid_property_id' }, 400);

  let result: { request_id: string; rows_deleted: number; storage_paths: string[] };
  try {
    result = await rest(token, env('SUPABASE_ANON_KEY')).rpc('delete_my_data', { p_property_id: propertyId });
  } catch (e) {
    const status = e instanceof RestError ? e.status : 502;
    return json({ error: e instanceof Error ? e.message : 'failed' }, status >= 400 && status < 500 ? status : 502);
  }

  let filesDeleted = 0;
  const names = result.storage_paths.map((p) => p.replace(/^backups\//, ''));
  if (names.length > 0) {
    const key = env('SUPABASE_SERVICE_ROLE_KEY');
    const res = await fetch(`${env('SUPABASE_URL').replace(/\/+$/, '')}/storage/v1/object/backups`, {
      method: 'DELETE',
      headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ prefixes: names }),
    });
    if (res.ok) filesDeleted = names.length;
    else console.error('delete-my-data: backup files not removed, status', res.status);
    await res.body?.cancel();
  }
  const leftovers = await removeFolder('backups', propertyId);
  const photos = await removeFolder('site-photos', propertyId);
  return json({
    request_id: result.request_id,
    rows_deleted: result.rows_deleted,
    files_deleted: filesDeleted + leftovers.deleted + photos.deleted,
    files_expected: names.length + leftovers.expected + photos.expected,
  });
});

/** Every object in <bucket>/<property_id>/, listed and removed in pages of 100 with the service key. */
async function removeFolder(bucket: 'backups' | 'site-photos', propertyId: string): Promise<{ deleted: number; expected: number }> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const base = `${env('SUPABASE_URL').replace(/\/+$/, '')}/storage/v1/object`;
  const headers = { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  let deleted = 0;
  let expected = 0;
  // At most 31 backups or 20 photos are in a folder; the bound is a safety net.
  for (let round = 0; round < 20; round++) {
    const list = await fetch(`${base}/list/${bucket}`, { method: 'POST', headers, body: JSON.stringify({ prefix: propertyId, limit: 100, offset: 0 }) });
    if (!list.ok) {
      console.error(`delete-my-data: ${bucket} not listed, status`, list.status);
      await list.body?.cancel();
      expected++;
      break;
    }
    const names = ((await list.json()) as Array<{ name: string; id: string | null }>).filter((o) => o.id !== null).map((o) => `${propertyId}/${o.name}`);
    if (names.length === 0) break;
    expected += names.length;
    const res = await fetch(`${base}/${bucket}`, { method: 'DELETE', headers, body: JSON.stringify({ prefixes: names }) });
    await res.body?.cancel();
    if (!res.ok) {
      console.error(`delete-my-data: ${bucket} not removed, status`, res.status);
      break;
    }
    deleted += names.length;
  }
  return { deleted, expected };
}
