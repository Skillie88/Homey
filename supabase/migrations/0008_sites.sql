-- "My website": a guesthouse's own simple page, made from one of three ready designs.
-- The owner fills in a few lines and adds photos in the app; guests contact the owner directly
-- (WhatsApp, phone, e-mail). The website shows it at /<lang>/stay/<slug> and <slug>.homesty.app
-- (apps/web/src/app/[lang]/(guest)/stay/[slug]/page.tsx), reading it with the secret key through
-- public.site_page. Everything on the page is what the owner typed, the photos they chose, and the
-- names (and, when they switch it on, the prices) of their rooms that are not archived.

create table if not exists public.sites (
  property_id text primary key,
  -- The address. Given on the first publish and kept from then on, also while the page is offline.
  slug text unique check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$' and slug !~ '--'),
  design text not null default 'coast' check (design in ('coast', 'garden', 'evening')),
  published boolean not null default false,
  content jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object'),
  updated_at timestamptz not null default now()
);
comment on table public.sites is 'A guesthouse''s own website. App users reach it only through get_my_site / save_my_site; the website through site_page (secret key).';

-- Server only: no policies, no direct access for anon or signed-in users.
alter table public.sites enable row level security;
revoke all on table public.sites from public, anon, authenticated;
grant select on table public.sites to service_role;

-- Addresses that belong to the website itself (keep in step with RESERVED_SLUGS in
-- packages/core/src/sites.ts), plus the made-up example, which has its own page.
create or replace function private.reserved_slugs() returns text[]
language sql immutable set search_path = '' as $$
  select array['www', 'app', 'api', 'admin', 'demo', 'demo-app', 'stay', 'login', 'account', 'dashboard', 'legal',
               'help', 'support', 'mail', 'homesty', 'en', 'si', 'ta', 'palm-rest']
$$;

-- The first problem in the page content, as an error name the app translates; null when it is fine.
-- Strict on purpose: only these keys, only these types and lengths, at most 8 photos, and every
-- photo in this property's own folder of the bucket "site-photos".
create or replace function private.site_content_problem(p_property_id text, p jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  k text;
  v jsonb;
  s text;
  ph jsonb;
  paths text[] := '{}';
  n int;
  -- Control characters other than line breaks (allowed only in "about").
  ctl constant text := '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]';
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 12000 then
    return 'invalid_content';
  end if;
  for k, v in select * from jsonb_each(p) loop
    if k not in ('name', 'place', 'tagline', 'about', 'whatsapp', 'phone', 'email', 'show_prices', 'photos', 'map') then
      return 'invalid_content';
    end if;
    if k = 'show_prices' then
      if jsonb_typeof(v) <> 'boolean' then return 'invalid_show_prices'; end if;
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
  -- On Supabase: every photo must have been uploaded to this property's folder.
  if cardinality(paths) > 0 and to_regclass('storage.objects') is not null then
    execute 'select count(*) from storage.objects where bucket_id = $1 and name = any ($2)' into n using 'site-photos', paths;
    if n <> cardinality(paths) then return 'invalid_photos'; end if;
  end if;
  return null;
end;
$$;

-- Properties whose photos the caller may upload: owner or manager, with an active plan.
create or replace function private.site_upload_property_ids() returns setof text
language sql stable security definer set search_path = '' as $$
  select m.property_id from public.property_members m
   where m.user_id = (select auth.uid()) and m.role in ('owner', 'manager')
     and private.subscription_allows_push(m.property_id)
$$;

create or replace function private.site_row(s public.sites) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('property_id', s.property_id, 'slug', s.slug, 'design', s.design,
                            'published', s.published, 'content', s.content, 'updated_at', s.updated_at,
                            'plan_active', private.subscription_allows_push(s.property_id))
$$;

-- The property's website, or null when none was saved yet. Any member may read it.
create or replace function public.get_my_site(p_property_id text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.sites;
begin
  perform private.require_member(p_property_id);
  select * into s from public.sites where property_id = p_property_id;
  if not found then
    return null;
  end if;
  return private.site_row(s);
end;
$$;

-- Save the website (owner or manager). p_publish true puts it online, false takes it offline.
-- Publishing needs an active plan; taking it offline always works. On the first publish the
-- address is the first free one of p_slug_candidates (the app sends guesthouseSlug's choices:
-- name, name + place, then with a number); after that the address never changes.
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
    perform private.require_push(p_property_id);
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

-- What the website shows at an address (secret key only): the published site of a property with
-- an active plan, and its rooms that are not archived. Prices only when the owner switched them on.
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
  if not found or not private.subscription_allows_push(s.property_id) then
    return null;
  end if;
  v_prices := coalesce((s.content ->> 'show_prices')::boolean, false);
  return jsonb_build_object(
    'slug', s.slug, 'design', s.design, 'content', s.content, 'updated_at', s.updated_at,
    'rooms', coalesce((
      select jsonb_agg(case when v_prices then jsonb_build_object('name', r.name, 'rate_minor', r.base_rate_minor, 'currency', r.currency)
                            else jsonb_build_object('name', r.name) end
                       order by r.sort, r.name)
        from public.rooms r where r.property_id = s.property_id and r.archived = 0), '[]'::jsonb));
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
     where s.published and s.slug is not null and private.subscription_allows_push(s.property_id)
     order by s.slug;
end;
$$;

-- "Delete my data" (0004_sync.sql) starts by recording a deletion request; the website goes in the
-- same transaction. Its photos are Storage objects, which SQL may not delete: the delete-my-data
-- edge function removes the property's folder of "site-photos" with the secret key.
create or replace function private.drop_site() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.sites where property_id = new.property_id;
  return new;
end;
$$;
drop trigger if exists drop_site on public.deletion_requests;
create trigger drop_site after insert on public.deletion_requests
for each row execute function private.drop_site();

revoke execute on function private.reserved_slugs(), private.site_content_problem(text, jsonb), private.site_upload_property_ids(),
  private.site_row(public.sites), private.drop_site() from public;
-- Used inside the Storage policies below, which run with the caller's privileges.
grant execute on function private.site_upload_property_ids() to authenticated;

revoke execute on function public.get_my_site(text), public.save_my_site(text, text, jsonb, boolean, text[]),
  public.site_page(text), public.published_sites() from public, anon;
grant execute on function public.get_my_site(text), public.save_my_site(text, text, jsonb, boolean, text[]) to authenticated, service_role;
revoke execute on function public.site_page(text), public.published_sites() from authenticated;
grant execute on function public.site_page(text), public.published_sites() to service_role;

-- Photos: public bucket "site-photos" (anyone may look at a published page's photos by their
-- address). Only an owner or manager writes, only into <property_id>/…, only images of at most
-- 1.5 MB. Nobody but the property's owner and manager can list the folder. Only runs where
-- Supabase Storage exists (skipped on plain Postgres), like 0005_storage.sql.
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('site-photos', 'site-photos', true, 1572864, array['image/jpeg'])
    on conflict (id) do update set public = true, file_size_limit = 1572864, allowed_mime_types = array['image/jpeg'];

    execute 'drop policy if exists homey_site_photos_insert on storage.objects';
    execute $policy$
      create policy homey_site_photos_insert on storage.objects for insert to authenticated
        with check (bucket_id = 'site-photos'
                    and (storage.foldername(name))[1] in (select private.site_upload_property_ids())
                    and array_length(storage.foldername(name), 1) = 1
                    and lower(storage.extension(name)) = 'jpg')
    $policy$;
    -- Listing and removing (the Storage API needs both to delete): owner and manager of the property.
    execute 'drop policy if exists homey_site_photos_read on storage.objects';
    execute $policy$
      create policy homey_site_photos_read on storage.objects for select to authenticated
        using (bucket_id = 'site-photos' and (storage.foldername(name))[1] in (select private.my_property_ids(array['owner', 'manager'])))
    $policy$;
    execute 'drop policy if exists homey_site_photos_delete on storage.objects';
    execute $policy$
      create policy homey_site_photos_delete on storage.objects for delete to authenticated
        using (bucket_id = 'site-photos' and (storage.foldername(name))[1] in (select private.my_property_ids(array['owner', 'manager'])))
    $policy$;
    -- No update policy: a photo is never overwritten, a new one gets a new name.
  end if;
end $$;
