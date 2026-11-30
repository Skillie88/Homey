-- Accounts: who may link a guesthouse, deleting while a payment runs, and staff added before they
-- have an account. Safe to apply more than once.
--
-- 1. claim_property(p_property_id, p_again default false) replaces claim_property(p_property_id).
--    A guesthouse id that nobody is a member of may be claimed only when nothing of someone else
--    is left under it:
--      - a deletion record of another account, a subscription row (billing record) that is not the
--        caller's own deleted guesthouse, or synced rows (members gone with their login): refused
--        with `property_unavailable`, so no other account (a staff device that knows the id, for
--        one) ever becomes owner of the data, the website address or the paid subscription;
--      - the caller's own guesthouse whose Cloud data the caller deleted: refused with
--        `property_deleted` unless p_again is true, which the app sends only when the owner tapped
--        "Upload again". A browser or an older app that links by itself never re-uploads it.
--    Older apps call it with p_property_id only: PostgREST then uses p_again's default.
-- 2. delete_my_data refuses with `subscription_active` while a payment can still charge the owner
--    (private.subscription_running): otherwise the owner loses access to it (the membership is
--    deleted, the account page lists nothing, the payment portal says owner_only) and keeps paying.
-- 3. add_member for an e-mail without an account keeps an invitation (public.member_invites); a
--    trigger on auth.users lets that person in when the account is made (their first sign-in).

-- ------------------------------------------------------------------ helpers

-- A payment that can still charge the owner: anything Stripe has not ended for good. Also
-- past_due, unpaid, incomplete and paused: the owner can still pay, or cancel, there.
create or replace function private.subscription_running(p_property_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.subscriptions s
     where s.property_id = p_property_id and s.status not in ('canceled', 'incomplete_expired')
  )
$$;
revoke execute on function private.subscription_running(text) from public;

-- claim_property looks deletions up by guesthouse.
create index if not exists deletion_requests_property_idx on public.deletion_requests (property_id);

-- ------------------------------------------------------------ claim_property

drop function if exists public.claim_property(text);

create or replace function public.claim_property(p_property_id text, p_again boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text;
  v_mine_deleted boolean;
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
    if exists (select 1 from public.deletion_requests d where d.property_id = p_property_id and d.requested_by is distinct from v_uid) then
      raise exception 'property_unavailable' using errcode = 'PT403';
    end if;
    v_mine_deleted := exists (select 1 from public.deletion_requests d where d.property_id = p_property_id and d.requested_by = v_uid);
    if not v_mine_deleted and (
         exists (select 1 from public.subscriptions s where s.property_id = p_property_id)
      or exists (select 1 from public.property p where p.id = p_property_id)) then
      raise exception 'property_unavailable' using errcode = 'PT403';
    end if;
    if v_mine_deleted and not coalesce(p_again, false) then
      raise exception 'property_deleted' using errcode = 'PT409',
        detail = 'The owner deleted the Cloud data of this guesthouse.',
        hint = 'Link it again only when the owner asks to upload it again (p_again).';
    end if;
    insert into public.property_members (property_id, user_id, role) values (p_property_id, v_uid, 'owner');
    v_role := 'owner';
  end if;
  return jsonb_build_object('property_id', p_property_id, 'role', v_role);
end;
$$;

revoke execute on function public.claim_property(text, boolean) from public, anon;
grant execute on function public.claim_property(text, boolean) to authenticated, service_role;

-- ------------------------------------------------------------ delete_my_data

-- Same as 0004_sync.sql, plus: refused while a payment runs, and the invitations go too.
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
  if private.subscription_running(p_property_id) then
    raise exception 'subscription_active' using errcode = 'PT409',
      detail = 'The Cloud payment of this guesthouse still runs.',
      hint = 'Stop the payment on the account page first, then delete.';
  end if;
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
  delete from public.member_invites where property_id = p_property_id;
  delete from public.property_members where property_id = p_property_id;

  update public.deletion_requests set completed_at = now(), rows_deleted = v_total where id = v_id;
  return jsonb_build_object('request_id', v_id, 'rows_deleted', v_total, 'storage_paths', v_paths);
end;
$$;

-- --------------------------------------------------------------- invitations

-- Staff the owner added before they had an account. Server only: RLS on, no policies, no grants.
create table if not exists public.member_invites (
  property_id text not null,
  email text not null check (email = lower(btrim(email)) and email <> ''),
  role text not null check (role in ('manager', 'staff')),
  app_user_id text,
  invited_by uuid,
  created_at timestamptz not null default now(),
  primary key (property_id, email)
);
create index if not exists member_invites_email_idx on public.member_invites (email);
alter table public.member_invites enable row level security;
revoke all on public.member_invites from public, anon, authenticated;

-- Same contract as 0002_cloud.sql; an e-mail without an account becomes an invitation instead of
-- `user_not_found`. Answer: {user_id, role} or, for an invitation, {user_id: null, role, invited: true}.
create or replace function public.add_member(p_property_id text, p_email text, p_role text, p_app_user_id text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if private.require_member(p_property_id) <> 'owner' then
    raise exception 'owner_only' using errcode = 'PT403';
  end if;
  if p_role not in ('manager', 'staff') then
    raise exception 'invalid_role' using errcode = 'PT400';
  end if;
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or length(v_email) > 254 then
    raise exception 'invalid_email' using errcode = 'PT400';
  end if;
  select u.id into v_user from auth.users u where lower(u.email) = v_email;
  if v_user is null then
    insert into public.member_invites (property_id, email, role, app_user_id, invited_by)
    values (p_property_id, v_email, p_role, p_app_user_id, (select auth.uid()))
    on conflict (property_id, email) do update
      set role = excluded.role, app_user_id = excluded.app_user_id, invited_by = excluded.invited_by, created_at = now();
    return jsonb_build_object('user_id', null, 'role', p_role, 'invited', true);
  end if;
  insert into public.property_members (property_id, user_id, role, app_user_id)
  values (p_property_id, v_user, p_role, p_app_user_id)
  on conflict (property_id, user_id) do update set role = excluded.role, app_user_id = excluded.app_user_id
    where public.property_members.role <> 'owner';
  delete from public.member_invites where property_id = p_property_id and email = v_email;
  return jsonb_build_object('user_id', v_user, 'role', p_role);
end;
$$;

-- A new account (Supabase makes it when the person first asks for a sign-in code): the guesthouses
-- that invited this e-mail let it in. Signing in still needs the code sent to that e-mail. Never
-- stops the account from being made: a failure here only leaves the invitation waiting.
create or replace function private.accept_member_invites() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(coalesce(new.email, '')));
begin
  if v_email = '' then
    return new;
  end if;
  begin
    insert into public.property_members (property_id, user_id, role, app_user_id)
    select i.property_id, new.id, i.role, i.app_user_id
      from public.member_invites i
     where i.email = v_email
       and exists (select 1 from public.property_members o where o.property_id = i.property_id and o.role = 'owner')
    on conflict (property_id, user_id) do nothing;
    delete from public.member_invites where email = v_email;
  exception when others then
    raise warning 'accept_member_invites: % (%)', sqlerrm, sqlstate;
  end;
  return new;
end;
$$;
revoke execute on function private.accept_member_invites() from public;

drop trigger if exists homey_accept_member_invites on auth.users;
create trigger homey_accept_member_invites
  after insert or update of email on auth.users
  for each row execute function private.accept_member_invites();
