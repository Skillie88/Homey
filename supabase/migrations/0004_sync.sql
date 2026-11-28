-- Sync RPCs. They mirror, rule for rule, the reference implementation MemorySyncServer in
-- packages/core/src/sync.ts (which the device test-suite runs against):
--
--   push  append-only table : insert … on conflict (id) do nothing
--         master data       : insert, or update only when (updated_at, updated_by_device) is strictly newer
--         every accepted row gets the next value of the one global sequence as server_seq
--         rows of another property, unknown tables, and tables the role may not write are skipped
--   pull  rows with server_seq > since, ordered by server_seq, at most p_limit, plus cursor and "more"
--
-- Both are idempotent: sending or receiving a batch twice changes nothing.
-- Table and column names come only from private.sync_tables (generated from schema.ts), never from
-- the request; row values are bound parameters.

create or replace function public.sync_push(p_property_id text, p_device_id text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_role text;
  v_item jsonb;
  v_row jsonb;
  v_tbl private.sync_tables%rowtype;
  v_cols text;
  v_n bigint;
  v_accepted bigint := 0;
  v_skipped bigint := 0;
begin
  v_role := private.require_member(p_property_id);
  perform private.require_push(p_property_id);
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows_must_be_an_array' using errcode = 'PT400';
  end if;
  if jsonb_array_length(p_rows) > 2000 then
    raise exception 'batch_too_large' using errcode = 'PT413';
  end if;
  -- One writer per property at a time: keeps server_seq order = commit order for this property.
  perform private.lock_property(p_property_id);

  for v_item in select value from jsonb_array_elements(p_rows) loop
    v_row := v_item -> 'row';
    select * into v_tbl from private.sync_tables s where s.table_name = v_item ->> 'table';
    if not found
       or v_row is null or jsonb_typeof(v_row) <> 'object'
       or coalesce(v_row ->> 'id', '') = ''
       or v_row ->> 'property_id' is distinct from p_property_id
       or not (v_role = any (v_tbl.push_roles)) then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    select string_agg(format('%I', c), ', ' order by o) into v_cols from unnest(v_tbl.cols) with ordinality as u (c, o);

    if v_tbl.kind = 'A' then
      execute format(
        'insert into public.%1$I (%2$s, server_seq)
           select %2$s, nextval(''public.homey_server_seq'') from jsonb_populate_record(null::public.%1$I, $1)
         on conflict (id) do nothing',
        v_tbl.table_name, v_cols)
      using v_row;
    else
      -- "collate C": compare timestamps and device ids byte-wise, exactly like the devices do.
      -- The property_id guard stops a row id from another tenant ever being overwritten.
      execute format(
        'insert into public.%1$I as t (%2$s, server_seq)
           select %2$s, nextval(''public.homey_server_seq'') from jsonb_populate_record(null::public.%1$I, $1)
         on conflict (id) do update set (%2$s, server_seq) = (select %3$s, excluded.server_seq)
           where t.property_id = excluded.property_id
             and (excluded.updated_at collate "C", excluded.updated_by_device collate "C")
               > (t.updated_at collate "C", t.updated_by_device collate "C")',
        v_tbl.table_name, v_cols,
        (select string_agg(format('excluded.%I', c), ', ' order by o) from unnest(v_tbl.cols) with ordinality as u (c, o)))
      using v_row;
    end if;
    get diagnostics v_n = row_count;
    if v_n > 0 then
      v_accepted := v_accepted + v_n;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  return jsonb_build_object('accepted', v_accepted, 'skipped', v_skipped);
end;
$$;

create or replace function public.sync_pull(p_property_id text, p_device_id text, p_since bigint, p_limit int default 200) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_role text;
  v_limit int := least(greatest(coalesce(p_limit, 200), 1), 1000);
  v_since bigint := coalesce(p_since, 0);
  v_union text;
  v_rows jsonb;
  v_count int;
  v_more boolean;
begin
  -- No subscription check here on purpose: after a subscription lapses the data must stay
  -- readable and exportable.
  v_role := private.require_member(p_property_id);

  -- One index range scan per visible table on (property_id, server_seq), each already limited.
  select string_agg(
           format(
             '(select %1$L::text as tbl, x.server_seq as seq, %2$s as r from public.%1$I x
                where x.property_id = $1 and x.server_seq > $2 order by x.server_seq limit $3)',
             s.table_name,
             case when v_role = 'staff' and cardinality(s.staff_masked) > 0
                  then format('(to_jsonb(x) - ''server_seq'') || %L::jsonb',
                              (select jsonb_object_agg(m, null) from unnest(s.staff_masked) as m))
                  else 'to_jsonb(x) - ''server_seq''' end),
           ' union all ' order by s.ord)
    into v_union
    from private.sync_tables s
   where v_role = any (s.pull_roles);

  if v_union is null then
    return jsonb_build_object('rows', '[]'::jsonb, 'cursor', v_since, 'more', false);
  end if;

  execute format(
    'select coalesce(jsonb_agg(jsonb_build_object(''table'', q.tbl, ''row'', q.r, ''seq'', q.seq) order by q.seq), ''[]''::jsonb), count(*)
       from (select u.tbl, u.seq, u.r from (%s) u order by u.seq limit $3) q',
    v_union)
  into v_rows, v_count
  using p_property_id, v_since, v_limit + 1;

  v_more := v_count > v_limit;
  if v_more then
    v_rows := v_rows - v_limit;  -- drop the look-ahead row
  end if;
  return jsonb_build_object(
    'rows', v_rows,
    'cursor', coalesce((v_rows -> -1 ->> 'seq')::bigint, v_since),
    'more', v_more);
end;
$$;

-- ------------------------------------------------------- portability, deletion

-- Everything stored for a property, as one JSON document (data portability / backups).
-- Owner, or the service key for the daily backup.
create or replace function public.export_my_data(p_property_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  v_rows jsonb;
  v_tables jsonb := '{}'::jsonb;
begin
  if not private.is_service_role() and private.require_member(p_property_id) <> 'owner' then
    raise exception 'owner_only' using errcode = 'PT403';
  end if;
  for t in select table_name from private.sync_tables order by ord loop
    execute format(
      'select coalesce(jsonb_agg(to_jsonb(x) - ''server_seq'' order by x.server_seq), ''[]''::jsonb) from public.%I x where x.property_id = $1',
      t.table_name)
    into v_rows using p_property_id;
    v_tables := v_tables || jsonb_build_object(t.table_name, v_rows);
  end loop;
  return jsonb_build_object(
    'format', 'homey-cloud-export', 'version', 1, 'property_id', p_property_id,
    'exported_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'tables', v_tables);
end;
$$;

-- "Delete my data": removes every row of the property from the cloud, including the append-only
-- financial tables (the one deliberate exception to append-only, see private.append_only).
-- Returns the Storage paths of the property's backup files; the caller (edge function
-- delete-my-data, service key) removes those objects through the Storage API.
-- The device keeps its local data; the Stripe subscription row is kept as a billing record.
create or replace function public.delete_my_data(p_property_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  v_id uuid;
  v_n bigint;
  v_total bigint := 0;
  v_paths jsonb;
begin
  if private.require_member(p_property_id) <> 'owner' then
    raise exception 'owner_only' using errcode = 'PT403';
  end if;
  perform private.lock_property(p_property_id);
  insert into public.deletion_requests (property_id, requested_by)
  values (p_property_id, (select auth.uid())) returning id into v_id;

  perform set_config('homey.purge', 'on', true);
  for t in select table_name from private.sync_tables order by ord desc loop
    execute format('delete from public.%I where property_id = $1', t.table_name) using p_property_id;
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;
  end loop;
  perform set_config('homey.purge', 'off', true);

  select coalesce(jsonb_agg(b.storage_path), '[]'::jsonb) into v_paths from public.backups b where b.property_id = p_property_id;
  delete from public.backups where property_id = p_property_id;
  delete from public.import_drafts where property_id = p_property_id;
  delete from public.inbound_addresses where property_id = p_property_id;
  delete from public.property_members where property_id = p_property_id;

  update public.deletion_requests set completed_at = now(), rows_deleted = v_total where id = v_id;
  return jsonb_build_object('request_id', v_id, 'rows_deleted', v_total, 'storage_paths', v_paths);
end;
$$;

-- Server-side ledger health for one property: the trial balance must be zero and every entry must
-- balance. (Not a constraint: an entry and its lines may arrive in two consecutive batches.)
create or replace function public.ledger_check(p_property_id text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_service_role() and private.require_member(p_property_id) not in ('owner', 'manager') then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;
  return jsonb_build_object(
    'total', (select coalesce(sum(l.base_minor), 0) from public.journal_lines l where l.property_id = p_property_id),
    'unbalanced_entries', (
      select coalesce(jsonb_agg(e.entry_id), '[]'::jsonb)
        from (select l.entry_id from public.journal_lines l where l.property_id = p_property_id
               group by l.entry_id having sum(l.base_minor) <> 0 or count(*) < 2) e));
end;
$$;

-- ------------------------------------------------------------------ backups

-- Properties with a live subscription and no backup yet today (service key only).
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
                        where b.property_id = s.property_id and b.taken_at >= date_trunc('day', now()));
end;
$$;

-- Record a backup file written by the daily-backup edge function and expire restore points older
-- than 30 days. Returns the Storage paths the function must delete.
create or replace function public.take_backup(p_property_id text, p_storage_path text, p_size_bytes bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_expired jsonb;
begin
  if not private.is_service_role() then
    raise exception 'service_only' using errcode = 'PT403';
  end if;
  insert into public.backups (property_id, storage_path, size_bytes)
  values (p_property_id, p_storage_path, p_size_bytes) returning id into v_id;
  with gone as (
    delete from public.backups b
     where b.property_id = p_property_id and b.taken_at < now() - interval '30 days'
    returning b.storage_path
  )
  select coalesce(jsonb_agg(storage_path), '[]'::jsonb) into v_expired from gone;
  return jsonb_build_object('id', v_id, 'expired_paths', v_expired);
end;
$$;

revoke execute on function
  public.sync_push(text, text, jsonb), public.sync_pull(text, text, bigint, int), public.export_my_data(text),
  public.delete_my_data(text), public.ledger_check(text), public.backup_candidates(), public.take_backup(text, text, bigint)
from public, anon;
grant execute on function
  public.sync_push(text, text, jsonb), public.sync_pull(text, text, bigint, int), public.export_my_data(text),
  public.delete_my_data(text), public.ledger_check(text)
to authenticated;
grant execute on function public.export_my_data(text), public.ledger_check(text), public.backup_candidates(), public.take_backup(text, text, bigint)
to service_role;

-- Supabase grants EXECUTE on new public functions to "authenticated" by default; these two are for
-- the service role only (they also refuse other callers themselves).
revoke execute on function public.backup_candidates(), public.take_backup(text, text, bigint) from authenticated;

-- Daily backup at 20:30 UTC (02:00 in Sri Lanka): pg_cron calls the daily-backup edge function.
-- Skipped silently where pg_cron / pg_net are not installed (local Postgres, tests).
-- Set the two values once per project:
--   insert into private.config values ('functions_url', 'https://<ref>.functions.supabase.co'), ('cron_secret', '<random>')
--   on conflict (key) do update set value = excluded.value;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'homey-daily-backup';
    perform cron.schedule(
      'homey-daily-backup',
      '30 20 * * *',
      $job$
        select net.http_post(
          url := (select value from private.config where key = 'functions_url') || '/daily-backup',
          headers := jsonb_build_object('content-type', 'application/json',
                                        'x-cron-secret', (select value from private.config where key = 'cron_secret')),
          body := '{}'::jsonb)
        where exists (select 1 from private.config where key = 'functions_url')
      $job$);
  end if;
end $$;
