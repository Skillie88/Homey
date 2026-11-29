-- "My website" is free: publishing, adding photos and showing the page no longer need the paid
-- Cloud plan, only a signed-in owner or manager of the guesthouse (as for saving, which never
-- needed a plan). Everything else of 0008_sites.sql stays as it was: who may save, reserved and
-- taken addresses, the strict content check, at most 8 photos on the page, every photo in the
-- property's own folder, and "Delete my data".
--
-- What changes:
--  * Rooms. A free guesthouse has nothing on the server, so the page can no longer read the synced
--    table public.rooms. The app now sends the rooms with the content on every save, under
--    content.rooms: at most 30 entries of {name}, or {name, rate_minor, currency} when "show prices"
--    is on. They are checked as strictly as the rest, and site_page returns exactly those, with
--    prices only while "show prices" is on.
--  * No plan check in save_my_site, site_page, published_sites and the photo upload policy.
--  * Photos, now open to accounts without a plan: still only JPEGs of at most 1.5 MB (bucket limit),
--    still only into <property_id>/ of a guesthouse where the caller is owner or manager. New: at
--    most 20 files per guesthouse folder and 60 per account (all folders of the guesthouses it owns
--    or manages together), so a free account cannot use the public bucket as free storage by
--    claiming many guesthouses.
--  * site_row keeps the key plan_active, always true now, for app versions from before this
--    migration (they show "online" only when it is true).

-- The first problem in the page content, as an error name the app translates; null when it is fine.
-- As in 0008, plus the key "rooms".
create or replace function private.site_content_problem(p_property_id text, p jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  k text;
  v jsonb;
  s text;
  ph jsonb;
  r jsonb;
  paths text[] := '{}';
  priced boolean := false;
  n int;
  -- Control characters other than line breaks (allowed only in "about").
  ctl constant text := '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]';
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 12000 then
    return 'invalid_content';
  end if;
  for k, v in select * from jsonb_each(p) loop
    if k not in ('name', 'place', 'tagline', 'about', 'whatsapp', 'phone', 'email', 'show_prices', 'photos', 'map', 'rooms') then
      return 'invalid_content';
    end if;
    if k = 'show_prices' then
      if jsonb_typeof(v) <> 'boolean' then return 'invalid_show_prices'; end if;
      continue;
    end if;
    if k = 'rooms' then
      -- [{name}] or [{name, rate_minor, currency}]: nothing else, at most 30.
      if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > 30 then return 'invalid_rooms'; end if;
      for r in select * from jsonb_array_elements(v) loop
        if jsonb_typeof(r) <> 'object' or jsonb_typeof(r -> 'name') is distinct from 'string' then
          return 'invalid_rooms';
        end if;
        s := r ->> 'name';
        if length(btrim(s)) < 1 or length(s) > 80 or s ~ ctl or s ~ '[\r\n]' then
          return 'invalid_rooms';
        end if;
        if (select count(*) from jsonb_object_keys(r)) = 1 then
          continue;
        end if;
        if (select count(*) from jsonb_object_keys(r)) <> 3
           or jsonb_typeof(r -> 'rate_minor') is distinct from 'number'
           or (r ->> 'rate_minor') !~ '^[1-9][0-9]{0,9}$'
           or jsonb_typeof(r -> 'currency') is distinct from 'string'
           or (r ->> 'currency') not in ('LKR', 'USD', 'EUR') then
          return 'invalid_rooms';
        end if;
        priced := true;
      end loop;
      continue;
    end if;
    if k = 'photos' then
      if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > 8 then return 'invalid_photos'; end if;
      for ph in select * from jsonb_array_elements(v) loop
        if jsonb_typeof(ph) <> 'object'
           or (select count(*) from jsonb_object_keys(ph)) <> 3
           or jsonb_typeof(ph -> 'path') is distinct from 'string'
           or jsonb_typeof(ph -> 'w') is distinct from 'number'
           or jsonb_typeof(ph -> 'h') is distinct from 'number' then
          return 'invalid_photos';
        end if;
        s := ph ->> 'path';
        -- <property_id>/<random name>.jpg: nothing outside the property's own folder, no "..".
        if left(s, length(p_property_id) + 1) <> p_property_id || '/'
           or substr(s, length(p_property_id) + 2) !~ '^[a-z0-9-]{8,64}\.jpg$'
           or s = any (paths) then
          return 'invalid_photos';
        end if;
        if (ph ->> 'w') !~ '^[1-9][0-9]{0,4}$' or (ph ->> 'h') !~ '^[1-9][0-9]{0,4}$'
           or (ph ->> 'w')::int > 10000 or (ph ->> 'h')::int > 10000 then
          return 'invalid_photos';
        end if;
        paths := paths || s;
      end loop;
      continue;
    end if;
    -- Every other key is text.
    if jsonb_typeof(v) <> 'string' then return 'invalid_' || k; end if;
    s := v #>> '{}';
    if k = 'about' then
      if length(s) > 1500 or s ~ ctl then return 'invalid_about'; end if;
      continue;
    end if;
    if s ~ ctl or s ~ '[\r\n]' then return 'invalid_' || k; end if;
    if (k = 'name' and (length(btrim(s)) < 1 or length(s) > 80))
       or (k = 'place' and length(s) > 60)
       or (k = 'tagline' and length(s) > 140)
       -- International form without "+": country code, then the number (wa.me wants exactly this).
       or (k = 'whatsapp' and s <> '' and s !~ '^[1-9][0-9]{7,14}$')
       or (k = 'phone' and s <> '' and s !~ '^\+?[0-9][0-9 ]{5,18}[0-9]$')
       or (k = 'email' and s <> '' and (length(s) > 120 or s !~ '^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$'))
       -- Only a Google Maps link (what the Maps app's "Share" gives).
       or (k = 'map' and s <> '' and (length(s) > 400 or s !~ '^https://(maps\.app\.goo\.gl/|goo\.gl/maps/|(www\.)?google\.[a-z.]{2,6}/maps|maps\.google\.[a-z.]{2,6}/)[^\s<>"'']*$')) then
      return 'invalid_' || k;
    end if;
  end loop;
  if not p ? 'name' then return 'invalid_name'; end if;
  -- A price is stored only while it is shown: nothing hidden sits in the page's content.
  if priced and (p -> 'show_prices') is distinct from 'true'::jsonb then return 'invalid_rooms'; end if;
  -- On Supabase: every photo must have been uploaded to this property's folder.
  if cardinality(paths) > 0 and to_regclass('storage.objects') is not null then
    execute 'select count(*) from storage.objects where bucket_id = $1 and name = any ($2)' into n using 'site-photos', paths;
    if n <> cardinality(paths) then return 'invalid_photos'; end if;
  end if;
  return null;
end;
$$;

-- Properties whose photos the caller may upload: owner or manager. No plan needed any more.
create or replace function private.site_upload_property_ids() returns setof text
language sql stable security definer set search_path = '' as $$
  select m.property_id from public.property_members m
   where m.user_id = (select auth.uid()) and m.role in ('owner', 'manager')
$$;

-- Room for one more photo in this guesthouse's folder: fewer than 20 files there, and fewer than 60
-- in all folders of the guesthouses the caller owns or manages. Volatile, so that it also counts
-- the rows an earlier part of the same statement inserted. True where Storage does not exist.
create or replace function private.site_photo_room(p_folder text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_folder bigint;
  v_account bigint;
begin
  if to_regclass('storage.objects') is null then
    return true;
  end if;
  execute 'select count(*) filter (where split_part(o.name, ''/'', 1) = $2), count(*)
             from storage.objects o
            where o.bucket_id = $1
              and split_part(o.name, ''/'', 1) in (select private.my_property_ids(array[''owner'', ''manager'']))'
    into v_folder, v_account using 'site-photos', p_folder;
  return v_folder < 20 and v_account < 60;
end;
$$;

-- plan_active stays in the answer for app versions from before 0009: the page no longer depends on a plan.
create or replace function private.site_row(s public.sites) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('property_id', s.property_id, 'slug', s.slug, 'design', s.design,
                            'published', s.published, 'content', s.content, 'updated_at', s.updated_at,
                            'plan_active', true)
$$;

-- Save the website (owner or manager). p_publish true puts it online, false takes it offline. As in
-- 0008, without the plan check. On the first publish the address is the first free one of
-- p_slug_candidates; after that the address never changes.
create or replace function public.save_my_site(p_property_id text, p_design text, p_content jsonb, p_publish boolean, p_slug_candidates text[] default '{}')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_problem text;
  v_slug text;
  v_candidate text;
  s public.sites;
begin
  if private.require_member(p_property_id) not in ('owner', 'manager') then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;
  if p_design is null or p_design not in ('coast', 'garden', 'evening') then
    raise exception 'invalid_design' using errcode = 'PT400';
  end if;
  if p_publish is null then
    raise exception 'invalid_content' using errcode = 'PT400';
  end if;
  v_problem := private.site_content_problem(p_property_id, p_content);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'PT400';
  end if;
  if p_publish then
    if coalesce(p_content ->> 'whatsapp', '') = '' and coalesce(p_content ->> 'phone', '') = '' and coalesce(p_content ->> 'email', '') = '' then
      raise exception 'needs_contact' using errcode = 'PT400';
    end if;
  end if;

  perform private.lock_property(p_property_id);
  select slug into v_slug from public.sites where property_id = p_property_id;

  insert into public.sites as t (property_id, design, content, published, updated_at)
  values (p_property_id, p_design, p_content, false, now())
  on conflict (property_id) do update set design = excluded.design, content = excluded.content, updated_at = now();

  if p_publish and v_slug is null then
    if p_slug_candidates is null or cardinality(p_slug_candidates) > 20 then
      raise exception 'invalid_content' using errcode = 'PT400';
    end if;
    foreach v_candidate in array p_slug_candidates loop
      continue when v_candidate is null
        or v_candidate !~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$' or v_candidate ~ '--'
        or v_candidate = any (private.reserved_slugs());
      begin
        update public.sites set slug = v_candidate where property_id = p_property_id;
        v_slug := v_candidate;
        exit;
      exception when unique_violation then
        -- Taken by another guesthouse (also one saving at this very moment): try the next one.
        null;
      end;
    end loop;
    if v_slug is null then
      raise exception 'no_free_address' using errcode = 'PT409';
    end if;
  end if;

  update public.sites set published = p_publish where property_id = p_property_id returning * into s;
  return private.site_row(s);
end;
$$;

-- What the website shows at an address (secret key only): the published site, and the rooms the
-- app sent with it. Prices only while the owner shows them. The rooms are not repeated in content.
create or replace function public.site_page(p_slug text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.sites;
  v_prices boolean;
begin
  if not private.is_service_role() then
    raise exception 'service_only' using errcode = 'PT403';
  end if;
  select * into s from public.sites where slug = lower(p_slug) and published;
  if not found then
    return null;
  end if;
  v_prices := coalesce((s.content ->> 'show_prices')::boolean, false);
  return jsonb_build_object(
    'slug', s.slug, 'design', s.design, 'content', s.content - 'rooms', 'updated_at', s.updated_at,
    'rooms', coalesce((
      select jsonb_agg(case when v_prices and r.value ? 'rate_minor'
                            then jsonb_build_object('name', r.value -> 'name', 'rate_minor', r.value -> 'rate_minor', 'currency', r.value -> 'currency')
                            else jsonb_build_object('name', r.value -> 'name') end
                       order by r.ord)
        from jsonb_array_elements(case when jsonb_typeof(s.content -> 'rooms') = 'array' then s.content -> 'rooms' else '[]'::jsonb end)
             with ordinality as r(value, ord)), '[]'::jsonb));
end;
$$;

-- Every address the website shows right now, for the sitemap (secret key only).
create or replace function public.published_sites() returns table (slug text, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_service_role() then
    raise exception 'service_only' using errcode = 'PT403';
  end if;
  return query
    select s.slug, s.updated_at from public.sites s
     where s.published and s.slug is not null
     order by s.slug;
end;
$$;

revoke execute on function private.site_photo_room(text) from public;
-- Used inside the Storage policy below, which runs with the caller's privileges.
grant execute on function private.site_photo_room(text) to authenticated;

-- The upload policy of 0008 with the two limits added. Listing and deleting stay as in 0008.
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    execute 'drop policy if exists homey_site_photos_insert on storage.objects';
    execute $policy$
      create policy homey_site_photos_insert on storage.objects for insert to authenticated
        with check (bucket_id = 'site-photos'
                    and (storage.foldername(name))[1] in (select private.site_upload_property_ids())
                    and array_length(storage.foldername(name), 1) = 1
                    and lower(storage.extension(name)) = 'jpg'
                    and private.site_photo_room((storage.foldername(name))[1]))
    $policy$;
  end if;
end $$;
