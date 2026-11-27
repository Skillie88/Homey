-- Cloud-only tables and helpers (Cloud plan). Everything a device syncs lives in 0001_schema.sql.
--
-- Data residency: all tables, Storage objects and backups of a project live in the single region
-- chosen when the Supabase project is created (see docs/07-cloud.md and docs/05-pdpa.md). Record
-- that region in private.config ('data_region') at deploy time; the app shows it to the owner.

create table if not exists private.config (
  key text primary key,
  value text not null
);
insert into private.config (key, value) values ('data_region', 'unset') on conflict (key) do nothing;

-- Who may access which property, and as what. One row per login × property.
create table if not exists public.property_members (
  property_id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'manager', 'staff')),
  -- users.id inside the synced data: which app user this login acts as (audit log "who").
  app_user_id text,
  created_at timestamptz not null default now(),
  primary key (property_id, user_id)
);
create index if not exists property_members_user_idx on public.property_members (user_id);

-- Written only by the service role (Stripe webhook). Read by members; never by other tenants.
create table if not exists public.subscriptions (
  property_id text primary key,
  stripe_customer_id text,
  stripe_subscription_id text,
  plan text not null default 'cloud',
  status text not null,
  current_period_end timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists subscriptions_customer_idx on public.subscriptions (stripe_customer_id);
create index if not exists subscriptions_subscription_idx on public.subscriptions (stripe_subscription_id);

-- Unique inbound e-mail address per property: <local_part>@<inbound domain>.
create table if not exists public.inbound_addresses (
  property_id text primary key,
  local_part text not null unique check (local_part ~ '^[a-z0-9]{8,40}$'),
  created_at timestamptz not null default now()
);

-- Bookings extracted from forwarded e-mails / screenshots. A draft is never a booking:
-- the owner confirms it in the app, which creates the booking locally and syncs it like any other.
create table if not exists public.import_drafts (
  id uuid primary key default gen_random_uuid(),
  property_id text not null,
  source text not null check (source in ('email', 'screenshot', 'whatsapp')),
  raw_ref text,
  extracted_json jsonb not null,
  status text not null default 'draft' check (status in ('draft', 'confirmed', 'discarded')),
  created_at timestamptz not null default now(),
  confirmed_booking_id text,
  resolved_at timestamptz
);
create index if not exists import_drafts_property_idx on public.import_drafts (property_id, status, created_at desc);

-- Daily restore points (the file itself is in Storage bucket "backups").
create table if not exists public.backups (
  id uuid primary key default gen_random_uuid(),
  property_id text not null,
  taken_at timestamptz not null default now(),
  storage_path text not null,
  size_bytes bigint
);
create index if not exists backups_property_idx on public.backups (property_id, taken_at desc);

-- Evidence that a "delete my data" request was made and completed. Holds no guest data.
create table if not exists public.deletion_requests (
  id uuid primary key default gen_random_uuid(),
  property_id text not null,
  requested_by uuid,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  rows_deleted bigint
);
create index if not exists deletion_requests_user_idx on public.deletion_requests (requested_by);

-- ---------------------------------------------------------------- helpers
-- All helpers live in the non-exposed schema "private", run as their owner (they must read
-- property_members regardless of RLS), pin search_path, and always key on auth.uid().

create or replace function private.member_role(p_property_id text) returns text
language sql stable security definer set search_path = '' as $$
  select m.role from public.property_members m
   where m.property_id = p_property_id and m.user_id = (select auth.uid())
$$;

create or replace function private.is_member(p_property_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.property_members m
     where m.property_id = p_property_id and m.user_id = (select auth.uid())
  )
$$;

-- Set-returning form for RLS policies: evaluated once per statement, not once per row.
create or replace function private.my_property_ids(p_roles text[] default null) returns setof text
language sql stable security definer set search_path = '' as $$
  select m.property_id from public.property_members m
   where m.user_id = (select auth.uid()) and (p_roles is null or m.role = any (p_roles))
$$;

-- True for the service key (edge functions, Stripe webhook) and for direct maintenance sessions.
-- Uses the session's SET ROLE value, which a PostgREST client cannot influence.
create or replace function private.is_service_role() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(current_setting('role', true), '') = 'service_role'
      or (coalesce(current_setting('role', true), 'none') = 'none' and session_user in ('postgres', 'supabase_admin'))
$$;

-- Returns the caller's role for the property or raises. PT403 → HTTP 403 through PostgREST.
create or replace function private.require_member(p_property_id text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_role text;
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  v_role := private.member_role(p_property_id);
  if v_role is null then
    raise exception 'not_a_member' using errcode = 'PT403';
  end if;
  return v_role;
end;
$$;

-- Subscription gate for writes. A lapsed subscription never locks data in: reads, sync_pull and
-- export_my_data keep working; only pushing new data is refused.
create or replace function private.subscription_allows_push(p_property_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.subscriptions s
     where s.property_id = p_property_id and s.status in ('active', 'trialing', 'past_due')
  )
$$;

create or replace function private.require_push(p_property_id text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.subscription_allows_push(p_property_id) then
    raise exception 'subscription_lapsed' using errcode = 'PT402',
      detail = 'The Cloud subscription for this property is not active. Data stays readable and exportable.',
      hint = 'Renew the subscription to sync again.';
  end if;
end;
$$;

-- Everything that assigns server_seq for a property takes this lock first, so sequence values of
-- one property become visible in order and a pull cursor can never skip a row that commits late.
create or replace function private.lock_property(p_property_id text) returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended(p_property_id, 7421))
$$;

revoke execute on all functions in schema private from public;
grant usage on schema private to authenticated, service_role;
-- Needed inside RLS policies (policies run with the caller's privileges).
grant execute on function private.my_property_ids(text[]) to authenticated;
grant execute on function private.is_member(text), private.member_role(text) to authenticated;

-- ------------------------------------------------------------- public RPCs

-- First login of an owner: claim a property id that nobody has claimed yet. Property ids are
-- random UUIDs created on the owner's device, so only that device knows the id.
create or replace function public.claim_property(p_property_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'PT401';
  end if;
  if p_property_id is null or p_property_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'invalid_property_id' using errcode = 'PT400';
  end if;
  perform private.lock_property(p_property_id);
  select role into v_role from public.property_members where property_id = p_property_id and user_id = v_uid;
  if v_role is null then
    if exists (select 1 from public.property_members where property_id = p_property_id) then
      raise exception 'property_already_claimed' using errcode = 'PT403';
    end if;
    insert into public.property_members (property_id, user_id, role) values (p_property_id, v_uid, 'owner');
    v_role := 'owner';
  end if;
  return jsonb_build_object('property_id', p_property_id, 'role', v_role);
end;
$$;

-- Owner invites a staff login (which must already exist) and links it to an app user.
create or replace function public.add_member(p_property_id text, p_email text, p_role text, p_app_user_id text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
begin
  if private.require_member(p_property_id) <> 'owner' then
    raise exception 'owner_only' using errcode = 'PT403';
  end if;
  if p_role not in ('manager', 'staff') then
    raise exception 'invalid_role' using errcode = 'PT400';
  end if;
  select u.id into v_user from auth.users u where lower(u.email) = lower(trim(p_email));
  if v_user is null then
    raise exception 'user_not_found' using errcode = 'PT404';
  end if;
  insert into public.property_members (property_id, user_id, role, app_user_id)
  values (p_property_id, v_user, p_role, p_app_user_id)
  on conflict (property_id, user_id) do update set role = excluded.role, app_user_id = excluded.app_user_id
    where public.property_members.role <> 'owner';
  return jsonb_build_object('user_id', v_user, 'role', p_role);
end;
$$;

create or replace function public.remove_member(p_property_id text, p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if private.require_member(p_property_id) <> 'owner' then
    raise exception 'owner_only' using errcode = 'PT403';
  end if;
  delete from public.property_members where property_id = p_property_id and user_id = p_user_id and role <> 'owner';
end;
$$;

-- Register this device and give it a receipt series nobody else has (A, B, C … Z, AA, AB …).
-- Gapless receipt numbers are per device series, so two devices must never share a letter.
create or replace function public.register_device(p_property_id text, p_device_id text, p_device_name text, p_preferred_series text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_series text;
  v_now text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_n int := 0;
  v_candidate text;
begin
  perform private.require_member(p_property_id);
  perform private.require_push(p_property_id);
  if p_device_id is null or length(p_device_id) < 8 then
    raise exception 'invalid_device_id' using errcode = 'PT400';
  end if;
  perform private.lock_property(p_property_id);

  select d.series into v_series from public.devices d where d.id = p_device_id and d.property_id = p_property_id;
  if v_series is not null then
    return jsonb_build_object('device_id', p_device_id, 'series', v_series, 'created', false);
  end if;
  if exists (select 1 from public.devices d where d.id = p_device_id) then
    raise exception 'device_belongs_to_another_property' using errcode = 'PT403';
  end if;

  if p_preferred_series ~ '^[A-Z]{1,2}$'
     and not exists (select 1 from public.devices d where d.property_id = p_property_id and d.series = p_preferred_series) then
    v_series := p_preferred_series;
  else
    loop
      v_candidate := case when v_n < 26 then chr(65 + v_n)
                          else chr(65 + (v_n / 26) - 1) || chr(65 + (v_n % 26)) end;
      exit when not exists (select 1 from public.devices d where d.property_id = p_property_id and d.series = v_candidate);
      v_n := v_n + 1;
      if v_n >= 702 then
        raise exception 'no_series_left' using errcode = 'PT409';
      end if;
    end loop;
    v_series := v_candidate;
  end if;

  insert into public.devices (id, property_id, name, series, updated_at, updated_by_device, server_seq)
  values (p_device_id, p_property_id, coalesce(nullif(trim(p_device_name), ''), 'Phone'), v_series, v_now, p_device_id,
          nextval('public.homey_server_seq'));
  return jsonb_build_object('device_id', p_device_id, 'series', v_series, 'created', true);
end;
$$;

-- The property's inbound e-mail address (created on first use). Owner / manager.
create or replace function public.ensure_inbound_address(p_property_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_local text;
begin
  if private.require_member(p_property_id) not in ('owner', 'manager') then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;
  select local_part into v_local from public.inbound_addresses where property_id = p_property_id;
  if v_local is null then
    v_local := 'b' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 15);
    insert into public.inbound_addresses (property_id, local_part) values (p_property_id, v_local)
    on conflict (property_id) do nothing;
    select local_part into v_local from public.inbound_addresses where property_id = p_property_id;
  end if;
  return v_local;
end;
$$;

-- The app reports what the owner decided about a draft. Confirming does not create anything here:
-- the booking was created on the device and arrives through sync_push.
create or replace function public.resolve_import_draft(p_id uuid, p_status text, p_booking_id text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_property text;
begin
  select property_id into v_property from public.import_drafts where id = p_id;
  if v_property is null then
    raise exception 'draft_not_found' using errcode = 'PT404';
  end if;
  if private.require_member(v_property) not in ('owner', 'manager') then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;
  if p_status not in ('confirmed', 'discarded') then
    raise exception 'invalid_status' using errcode = 'PT400';
  end if;
  update public.import_drafts
     set status = p_status, confirmed_booking_id = case when p_status = 'confirmed' then p_booking_id end, resolved_at = now()
   where id = p_id and status = 'draft';
end;
$$;

-- Where this project's data is stored (shown in the app's Cloud screen).
create or replace function public.cloud_info() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('data_region', (select value from private.config where key = 'data_region'))
$$;

revoke execute on function
  public.claim_property(text), public.add_member(text, text, text, text), public.remove_member(text, uuid),
  public.register_device(text, text, text, text), public.ensure_inbound_address(text),
  public.resolve_import_draft(uuid, text, text), public.cloud_info()
from public, anon;
grant execute on function
  public.claim_property(text), public.add_member(text, text, text, text), public.remove_member(text, uuid),
  public.register_device(text, text, text, text), public.ensure_inbound_address(text),
  public.resolve_import_draft(uuid, text, text), public.cloud_info()
to authenticated, service_role;
