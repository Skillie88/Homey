-- Daily backup, for real (Cloud plan: a backup every day, 30 days of restore points).
--
-- 0004_sync.sql scheduled the job only where pg_cron and pg_net were already installed, and expected
-- someone to put a cron secret into private.config by hand and the same value into the edge
-- function's environment. This migration needs no person to handle a secret:
--   1. installs pg_cron and pg_net where the server offers them (Supabase);
--   2. makes the cron secret inside the database, once, and keeps it there (private.config);
--   3. cron_secret_ok(): the daily-backup function asks the database whether the header it received
--      is that secret, with the service key; the function itself never knows the value;
--   4. backup_candidates(): oldest backup first, and "today" is the UTC day the function uses;
--      expired_backups() / forget_backups(): restore points older than 30 days also expire for a
--      property whose plan has ended;
--   5. (re)schedules job "homey-daily-backup" at 20:30 UTC (02:00 in Sri Lanka).
-- The one value to set per project is private.config 'functions_url' (not a secret), e.g.
--   insert into private.config values ('functions_url', 'https://<project-ref>.supabase.co/functions/v1')
--   on conflict (key) do update set value = excluded.value;
-- Until it is set the job runs and does nothing.
--
-- Safe to run again, and on a plain Postgres without the extensions (tests): what cannot be done
-- there is skipped with a notice.

-- 1. Extensions ---------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    begin
      if exists (select 1 from pg_namespace where nspname = 'extensions') then
        create extension if not exists pg_net with schema extensions;  -- Supabase convention; objects live in schema "net"
      else
        create extension if not exists pg_net;
      end if;
    exception when others then
      raise warning 'pg_net not installed: %', sqlerrm;
    end;
  else
    raise notice 'pg_net is not available on this server: the daily backup is not scheduled';
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;  -- lives in pg_catalog, objects in schema "cron"
    exception when others then
      raise warning 'pg_cron not installed: %', sqlerrm;
    end;
  else
    raise notice 'pg_cron is not available on this server: the daily backup is not scheduled';
  end if;
end $$;

-- 2. The cron secret ----------------------------------------------------------------------------
-- 96 hex characters from three random UUIDs (gen_random_uuid() is built in and uses the server's
-- strong random source): 366 random bits. Made once; a second run keeps the stored value. Only an
-- empty or short value (a placeholder) is replaced. private.config is readable by no API role (0003).
insert into private.config (key, value)
values ('cron_secret',
        replace(pg_catalog.gen_random_uuid()::text, '-', '')
          || replace(pg_catalog.gen_random_uuid()::text, '-', '')
          || replace(pg_catalog.gen_random_uuid()::text, '-', ''))
on conflict (key) do update set value = excluded.value
  where length(private.config.value) < 32;

-- 3. The header check ---------------------------------------------------------------------------
-- True only when p_secret is the stored cron secret. Service key only. Never returns the secret.
-- The two values are compared as SHA-256 digests, so the time taken says nothing about how much
-- of the guess was right.
create or replace function public.cron_secret_ok(p_secret text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  v_stored text;
begin
  if not private.is_service_role() then
    raise exception 'service_only' using errcode = 'PT403';
  end if;
  if p_secret is null or p_secret = '' then
    return false;
  end if;
  select c.value into v_stored from private.config c where c.key = 'cron_secret';
  if v_stored is null or length(v_stored) < 32 then
    return false;
  end if;
  return pg_catalog.sha256(pg_catalog.convert_to(p_secret, 'UTF8'))
       = pg_catalog.sha256(pg_catalog.convert_to(v_stored, 'UTF8'));
end;
$$;

revoke execute on function public.cron_secret_ok(text) from public, anon, authenticated;
grant execute on function public.cron_secret_ok(text) to service_role;

-- 4. Who is due ---------------------------------------------------------------------------------
-- As in 0004, plus: "today" is the UTC day (the function names the file after the UTC date), and
-- the property whose last backup is oldest comes first, so one run that stops early (time limit,
-- 200 per run) never leaves the same properties behind day after day.
create or replace function public.backup_candidates() returns setof text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_service_role() then
    raise exception 'service_only' using errcode = 'PT403';
  end if;
  return query
    select s.property_id from public.subscriptions s
     where s.status in ('active', 'trialing', 'past_due')
       and exists (select 1 from public.property p where p.id = s.property_id)
       and not exists (select 1 from public.backups b
                        where b.property_id = s.property_id
                          and b.taken_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc'))
     order by (select max(b.taken_at) from public.backups b where b.property_id = s.property_id) asc nulls first,
              s.property_id;
end;
$$;

-- 4b. Expiry for every property -----------------------------------------------------------------
-- take_backup expires old restore points only for a property that is still backed up. When a plan
-- ends, nothing would remove its restore points any more. The daily run therefore asks for every
-- restore point older than 30 days, removes the files, and only then forgets the rows, so a file
-- that could not be removed is tried again the next day.
create or replace function public.expired_backups(p_limit int default 500) returns setof text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_service_role() then
    raise exception 'service_only' using errcode = 'PT403';
  end if;
  return query
    select b.storage_path from public.backups b
     where b.taken_at < now() - interval '30 days'
     order by b.taken_at
     limit least(greatest(coalesce(p_limit, 500), 1), 1000);
end;
$$;

create or replace function public.forget_backups(p_paths text[]) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_n bigint;
begin
  if not private.is_service_role() then
    raise exception 'service_only' using errcode = 'PT403';
  end if;
  delete from public.backups b
   where b.storage_path = any (coalesce(p_paths, '{}'))
     and b.taken_at < now() - interval '30 days';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke execute on function public.expired_backups(int), public.forget_backups(text[]) from public, anon, authenticated;
grant execute on function public.expired_backups(int), public.forget_backups(text[]) to service_role;

-- 5. The schedule -------------------------------------------------------------------------------
-- The command only refers to private.config, so cron.job holds no secret. pg_net keeps the request,
-- header included, in net.http_request_queue until it is sent and then deletes it; net._http_response
-- keeps the function's answer (counts only) for 6 hours. The timeout is the function's own limit
-- (150 s), not pg_net's default of 2 s, so the answer is recorded instead of "timed out".
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is not null then
    perform cron.unschedule(jobid) from cron.job where jobname = 'homey-daily-backup';
    perform cron.schedule(
      'homey-daily-backup',
      '30 20 * * *',
      $job$
        select net.http_post(
          url := rtrim((select value from private.config where key = 'functions_url'), '/') || '/daily-backup',
          headers := jsonb_build_object('content-type', 'application/json',
                                        'x-cron-secret', (select value from private.config where key = 'cron_secret')),
          body := '{}'::jsonb,
          timeout_milliseconds := 150000)
        where exists (select 1 from private.config where key = 'functions_url')
          and exists (select 1 from private.config where key = 'cron_secret')
      $job$);
  else
    raise notice 'pg_cron or pg_net missing: job homey-daily-backup not scheduled';
  end if;
end $$;

-- Let PostgREST see cron_secret_ok at once (a no-op where nothing listens).
notify pgrst, 'reload schema';
