/**
 * Daily backup (Cloud plan). Called by pg_cron (job "homey-daily-backup", 0015_daily_backup.sql) with
 * the x-cron-secret header.
 *
 * The secret is made inside the database and stays there; this function does not know it. It asks
 * the database whether the header is that secret (cron_secret_ok, service key only). The function is
 * deployed without JWT verification, so this check is the only gate: no header, a wrong one, or any
 * error while checking → 403 and nothing is done.
 *
 * For every property with a live subscription and no backup yet today (UTC), oldest backup first:
 *   export_my_data → gzip → Storage "backups/<property>/<YYYY-MM-DD>.json.gz" → take_backup()
 * take_backup() expires restore points older than 30 days and returns their files for deletion.
 * Then, for every property (also those whose plan has ended): expired_backups() → remove the files
 * → forget_backups(), so a file that could not be removed is tried again the next day.
 * The owner may download a restore point with their login (Storage policy in 0005_storage.sql);
 * there is no screen for it yet, and the app cannot load this file (docs/07-cloud.md, section 8).
 */
import { env, json, type Rest, serviceRest } from '../_shared/http.ts';

const BUCKET = 'backups';
const MAX_PER_RUN = 200;
/**
 * Start no new property after this long, so the run answers within the platform's limit (150 s on
 * the free plan). Those left over are due first on the next run (backup_candidates: oldest first).
 */
const TIME_BUDGET_MS = 100_000;
/** Files older than this many days are removed even when no row points at them any more. */
const SWEEP_AFTER_DAYS = 31;
const FILE_NAME = /^\d{4}-\d{2}-\d{2}\.json\.gz$/;

/** The service client when the header is the database's cron secret; null otherwise, also on any error. */
async function authorised(req: Request): Promise<Rest | null> {
  const header = req.headers.get('x-cron-secret');
  if (!header) return null;
  try {
    const service = serviceRest();
    return (await service.rpc<unknown>('cron_secret_ok', { p_secret: header })) === true ? service : null;
  } catch (e) {
    console.error('daily-backup: secret check failed:', e instanceof Error ? e.message : 'unknown');
    return null;
  }
}

async function storage(method: 'POST' | 'DELETE', path: string, body: BodyInit, headers: Record<string, string>): Promise<Response> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const res = await fetch(`${env('SUPABASE_URL').replace(/\/+$/, '')}/storage/v1/object/${path}`, {
    method,
    headers: { apikey: key, authorization: `Bearer ${key}`, ...headers },
    body,
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`storage_${method}_${res.status}`);
  }
  return res;
}

/** The export streamed straight into gzip: the JSON is never held, parsed or copied in full. */
async function gzip(stream: ReadableStream<Uint8Array>): Promise<Blob> {
  // CompressionStream is typed as taking any BufferSource; a stream of Uint8Array is one of those.
  const gz = new CompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>;
  return await new Response(stream.pipeThrough(gz)).blob();
}

/**
 * Remove the files take_backup expired, plus any file in the property's folder dated more than 31
 * days ago: one that an earlier failed delete, or an upload whose take_backup failed, left behind.
 */
async function removeOld(propertyId: string, expired: string[], today: string): Promise<void> {
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - SWEEP_AFTER_DAYS * 86_400_000).toISOString().slice(0, 10);
  const listed = await storage('POST', `list/${BUCKET}`, JSON.stringify({ prefix: propertyId, limit: 1000, offset: 0 }), { 'content-type': 'application/json' });
  const left = ((await listed.json()) as Array<{ name: string; id: string | null }>)
    .filter((o) => o.id !== null && FILE_NAME.test(o.name) && o.name.slice(0, 10) < cutoff)
    .map((o) => `${propertyId}/${o.name}`);
  const names = [...new Set([...expired, ...left])];
  if (names.length === 0) return;
  const res = await storage('DELETE', BUCKET, JSON.stringify({ prefixes: names }), { 'content-type': 'application/json' });
  await res.body?.cancel();
}

/** Restore points older than 30 days of any property: files first, rows after. Returns how many went. */
async function expireAll(service: Rest): Promise<number> {
  const paths = await service.rpc<string[]>('expired_backups');
  let gone = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    const res = await storage('DELETE', BUCKET, JSON.stringify({ prefixes: chunk.map((p) => p.replace(/^backups\//, '')) }), { 'content-type': 'application/json' });
    await res.body?.cancel();
    gone += await service.rpc<number>('forget_backups', { p_paths: chunk });
  }
  return gone;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const service = await authorised(req);
  if (!service) return json({ error: 'forbidden' }, 403);
  const started = Date.now();
  const date = new Date().toISOString().slice(0, 10);
  let done = 0;
  let failed = 0;
  let cleanupFailed = 0;
  let candidates: string[];
  try {
    candidates = (await service.rpc<string[]>('backup_candidates')).slice(0, MAX_PER_RUN);
  } catch (e) {
    console.error('daily-backup: cannot list properties:', e instanceof Error ? e.message : 'unknown');
    return json({ error: 'failed' }, 502);
  }
  let i = 0;
  for (; i < candidates.length && Date.now() - started < TIME_BUDGET_MS; i++) {
    const propertyId = candidates[i];
    const name = `${propertyId}/${date}.json.gz`;
    let expired: string[];
    try {
      const file = await gzip(await service.rpcBody('export_my_data', { p_property_id: propertyId }));
      const uploaded = await storage('POST', `${BUCKET}/${name}`, file, { 'content-type': 'application/gzip', 'x-upsert': 'true' });
      await uploaded.body?.cancel();
      const result = await service.rpc<{ expired_paths: string[] }>('take_backup', { p_property_id: propertyId, p_storage_path: `${BUCKET}/${name}`, p_size_bytes: file.size });
      expired = result.expired_paths.map((p) => p.replace(/^backups\//, ''));
      done++;
    } catch (e) {
      // One property failing must not stop the others; it is due again on the next run.
      console.error('daily-backup failed for one property:', e instanceof Error ? e.message : 'unknown');
      failed++;
      continue;
    }
    try {
      await removeOld(propertyId, expired, date);
    } catch (e) {
      // The backup itself is taken; files left behind are found by the next run's sweep.
      console.error('daily-backup: old files not removed for one property:', e instanceof Error ? e.message : 'unknown');
      cleanupFailed++;
    }
  }
  let expiredAll = 0;
  try {
    expiredAll = await expireAll(service);
  } catch (e) {
    console.error('daily-backup: expired restore points not removed:', e instanceof Error ? e.message : 'unknown');
    cleanupFailed++;
  }
  return json({ date, backed_up: done, failed, expired: expiredAll, cleanup_failed: cleanupFailed, not_reached: candidates.length - i });
});
