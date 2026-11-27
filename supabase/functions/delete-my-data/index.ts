/**
 * "Delete my data" (owner only).
 *
 * 1. Calls delete_my_data() with the owner's own login: the database checks that the caller is the
 *    owner, records the request, and removes every row of the property (see 0004_sync.sql).
 * 2. Removes the property's backup files from Storage with the service key.
 *
 * The data on the owner's phone is not touched; the Stripe subscription is cancelled separately on
 * the website (billing records are kept as the law requires).
 */
import { bearer, env, json, rest, RestError } from '../_shared/http.ts';

Deno.serve(async (req: Request): Promise<Response> => {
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
  return json({ request_id: result.request_id, rows_deleted: result.rows_deleted, files_deleted: filesDeleted, files_expected: names.length });
});
