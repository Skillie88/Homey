/**
 * Daily backup (Cloud plan). Called by pg_cron (see 0004_sync.sql) with the x-cron-secret header.
 *
 * For every property with a live subscription and no backup yet today:
 *   export_my_data → gzip → Storage "backups/<property>/<YYYY-MM-DD>.json.gz" → take_backup()
 * take_backup() expires restore points older than 30 days and returns their files for deletion.
 * The owner can download a restore point with their login (Storage policy in 0005_storage.sql).
 */
import { env, json, sameSecret, serviceRest } from '../_shared/http.ts';

const BUCKET = 'backups';
const MAX_PER_RUN = 200; // the cron job runs daily; a second run the same day picks up the rest

async function gzip(text: string): Promise<Blob> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return await new Response(stream).blob();
}

async function storage(method: 'POST' | 'DELETE', path: string, body: BodyInit, headers: Record<string, string>): Promise<void> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const res = await fetch(`${env('SUPABASE_URL').replace(/\/+$/, '')}/storage/v1/object/${path}`, {
    method,
    headers: { apikey: key, authorization: `Bearer ${key}`, ...headers },
    body,
  });
  if (!res.ok) throw new Error(`storage_${method}_${res.status}`);
  await res.body?.cancel();
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (!sameSecret(req.headers.get('x-cron-secret'), env('CRON_SECRET'))) return json({ error: 'forbidden' }, 403);
  const service = serviceRest();
  const date = new Date().toISOString().slice(0, 10);
  const done: string[] = [];
  const failed: string[] = [];
  let candidates: string[];
  try {
    candidates = (await service.rpc<string[]>('backup_candidates')).slice(0, MAX_PER_RUN);
  } catch (e) {
    console.error('daily-backup: cannot list properties:', e instanceof Error ? e.message : 'unknown');
    return json({ error: 'failed' }, 502);
  }
  for (const propertyId of candidates) {
    try {
      const dump = await service.rpc<unknown>('export_my_data', { p_property_id: propertyId });
      const file = await gzip(JSON.stringify(dump));
      const name = `${propertyId}/${date}.json.gz`;
      await storage('POST', `${BUCKET}/${name}`, file, { 'content-type': 'application/gzip', 'x-upsert': 'true' });
      const result = await service.rpc<{ expired_paths: string[] }>('take_backup', { p_property_id: propertyId, p_storage_path: `${BUCKET}/${name}`, p_size_bytes: file.size });
      const expired = result.expired_paths.map((p) => p.replace(`${BUCKET}/`, ''));
      if (expired.length > 0) await storage('DELETE', BUCKET, JSON.stringify({ prefixes: expired }), { 'content-type': 'application/json' });
      done.push(propertyId);
    } catch (e) {
      // One property failing must not stop the others; it is retried on the next run.
      console.error('daily-backup failed for one property:', e instanceof Error ? e.message : 'unknown');
      failed.push(propertyId);
    }
  }
  return json({ date, backed_up: done.length, failed: failed.length });
});
