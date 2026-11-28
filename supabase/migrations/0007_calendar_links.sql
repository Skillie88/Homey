-- Calendar links (iCal export): one secret link per room that the owner pastes into Booking.com,
-- Airbnb and Agoda, so those platforms block the nights that are already taken here.
-- The website serves GET /ical/<token>.ics (apps/web/src/app/ical/[file]/route.ts) with the secret
-- key; the feed holds dates only. Whoever knows the token can read which nights the room is taken,
-- nothing else, so the token is long and random and never derived from the property or room id.
create table if not exists public.calendar_links (
  token text primary key check (token ~ '^[0-9a-f]{32,}$'),
  property_id text not null,
  room_id text not null,
  created_at timestamptz not null default now(),
  unique (property_id, room_id)
);

-- Server only: no policies, and no direct access for anon or signed-in users. The app gets a token
-- through ensure_calendar_link; the website reads it with the secret key.
alter table public.calendar_links enable row level security;
revoke all on table public.calendar_links from public, anon, authenticated;
grant select on table public.calendar_links to service_role;

-- The room's calendar link token (created on first use). Owner / manager, like the inbound address.
create or replace function public.ensure_calendar_link(p_property_id text, p_room_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_token text;
begin
  if private.require_member(p_property_id) not in ('owner', 'manager') then
    raise exception 'not_allowed' using errcode = 'PT403';
  end if;
  -- Only a room this property has synced: a token never points at someone else's room.
  if not exists (select 1 from public.rooms where id = p_room_id and property_id = p_property_id) then
    raise exception 'room_not_found' using errcode = 'PT404';
  end if;
  select token into v_token from public.calendar_links where property_id = p_property_id and room_id = p_room_id;
  if v_token is null then
    -- Two random UUIDs without dashes: 64 hex characters, 244 random bits.
    v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into public.calendar_links (token, property_id, room_id) values (v_token, p_property_id, p_room_id)
    on conflict (property_id, room_id) do nothing;
    select token into v_token from public.calendar_links where property_id = p_property_id and room_id = p_room_id;
  end if;
  return v_token;
end;
$$;

-- "Delete my data" (0004_sync.sql) starts by recording a deletion request; the property's calendar
-- links go in the same transaction, so a deleted guesthouse leaves no readable link behind.
create or replace function private.drop_calendar_links() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.calendar_links where property_id = new.property_id;
  return new;
end;
$$;
drop trigger if exists drop_calendar_links on public.deletion_requests;
create trigger drop_calendar_links after insert on public.deletion_requests
for each row execute function private.drop_calendar_links();

revoke execute on function private.drop_calendar_links() from public;
revoke execute on function public.ensure_calendar_link(text, text) from public, anon;
grant execute on function public.ensure_calendar_link(text, text) to authenticated, service_role;
