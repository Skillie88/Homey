-- "My website" is part of the paid Cloud plan again. The plan rule of 0008_sites.sql comes back on
-- top of everything 0010_sites_free.sql added, which all stays: the rooms the app sends inside
-- content.rooms (and returns through site_page), the stricter content check, and the photo limits
-- (at most 20 files per guesthouse folder, 60 per account).
--
-- What changes:
--  * Publishing needs an active plan (private.subscription_allows_push). Saving a draft (p_publish
--    false) and taking a page offline do not: an owner without a plan can still fill in the texts
--    and choose a design.
--  * Adding a photo needs an active plan (the Storage upload policy). Listing and deleting do not,
--    so an owner can always clean up.
--  * site_page and published_sites show a page only while its plan is active. Nothing is deleted
--    when a plan ends: the page stays published, is just not shown (and not in the sitemap), and
--    shows again by itself once the plan is active again.
--  * site_row returns the real plan_active again.
--
-- The refusal on publishing. 0008 raised "subscription_lapsed" with HTTP 402. The released app
-- 0.1.2 (whose website screen says the website is free) turns every 402 into the English sentence
-- "The Cloud subscription is not active" and shows it as "Could not save: …", which reads as if a
-- subscription it never had has run out. Any other refusal it shows as "Could not save: <message>",
-- so the message is a plain sentence that explains the change, with HTTP 403. Newer apps know this
-- exact message (SITE_NEEDS_CLOUD in apps/mobile/src/lib/cloud.ts) and show their own translated text.
--
-- Safe to run on a database with 0001–0013, and again: only create or replace, and the Storage
-- policy is dropped and created (only where Supabase Storage exists, as in 0008 and 0010).

-- Properties whose photos the caller may upload: owner or manager, with an active plan.
create or replace function private.site_upload_property_ids() returns setof text
language sql stable security definer set search_path = '' as $$
  select m.property_id from public.property_members m
   where m.user_id = (select auth.uid()) and m.role in ('owner', 'manager')
     and private.subscription_allows_push(m.property_id)
$$;

-- plan_active is the real value again: false while the plan is not active (the page is not shown then).
create or replace function private.site_row(s public.sites) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('property_id', s.property_id, 'slug', s.slug, 'design', s.design,
                            'published', s.published, 'content', s.content, 'updated_at', s.updated_at,
                            'plan_active', private.subscription_allows_push(s.property_id))
$$;

-- Save the website (owner or manager). p_publish true puts it online and needs an active plan;
-- false saves it as a draft, or takes it offline, and always works. As in 0010 otherwise: on the
-- first publish the address is the first free one of p_slug_candidates; after that it never changes.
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
  -- Before the content check: without a plan, fixing a field would not help.
  if p_publish and not private.subscription_allows_push(p_property_id) then
    raise exception 'Your own website is now part of the Cloud plan.' using errcode = 'PT403',
      detail = 'site_needs_cloud: publishing a website needs an active Cloud plan. Saving a draft does not.';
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

-- What the website shows at an address (secret key only): the published site of a property with an
-- active plan, and the rooms the app sent with it. Prices only while the owner shows them.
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

-- Every address the website shows right now, for the sitemap (secret key only): only with an active plan.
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

-- create or replace keeps the grants of 0008 and 0010; repeated here so this file stands on its own.
revoke execute on function private.site_upload_property_ids(), private.site_row(public.sites) from public;
grant execute on function private.site_upload_property_ids() to authenticated;
revoke execute on function public.save_my_site(text, text, jsonb, boolean, text[]), public.site_page(text), public.published_sites() from public, anon;
grant execute on function public.save_my_site(text, text, jsonb, boolean, text[]) to authenticated, service_role;
revoke execute on function public.site_page(text), public.published_sites() from authenticated;
grant execute on function public.site_page(text), public.published_sites() to service_role;

-- The upload policy of 0010 (folder, .jpg, the 20/60 limits), now through the plan-checking
-- site_upload_property_ids again. Listing and deleting stay as in 0008: no plan needed.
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
