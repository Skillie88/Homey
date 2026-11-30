-- Cloud payments: whether Cloud is on is decided in one place, the subscription row itself.
--
-- Before: private.subscription_allows_push (0002), backup_candidates (0004, 0015) and the import
-- function looked at the status only, the licence (packages/core/src/licence.ts) at status and plan.
-- A subscription with a price that is not ours is stored with plan 'free' (apps/web/src/lib/billing.ts),
-- so the server let it sync while the app was told Cloud is off.
--
-- Now: grants_cloud is computed by Postgres from plan and status, cannot be written, and is what
-- every gate reads: the functions below, the inbound-email function, /api/licence and the account page.
--
-- cancel_at: when the owner chose "stop at the end of the period" in Manage payment, the moment Cloud
-- stops. Stripe keeps the subscription active until then; the account page and the app say until when.
-- Idempotent: safe to run again.

alter table public.subscriptions add column if not exists cancel_at timestamptz;

alter table public.subscriptions
  add column if not exists grants_cloud boolean
  generated always as (plan in ('cloud', 'pro') and status in ('active', 'trialing', 'past_due')) stored;

comment on column public.subscriptions.grants_cloud is
  'Cloud is on: our price (plan cloud or pro) and a live Stripe status (active, trialing, past_due). The only place this is decided.';

create or replace function private.subscription_allows_push(p_property_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.subscriptions s
     where s.property_id = p_property_id and s.grants_cloud
  )
$$;

-- As in 0015, with the plan's own rule instead of a list of statuses.
create or replace function public.backup_candidates() returns setof text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_service_role() then
    raise exception 'service_only' using errcode = 'PT403';
  end if;
  return query
    select s.property_id from public.subscriptions s
     where s.grants_cloud
       and exists (select 1 from public.property p where p.id = s.property_id)
       and not exists (select 1 from public.backups b
                        where b.property_id = s.property_id
                          and b.taken_at >= (date_trunc('day', now() at time zone 'utc') at time zone 'utc'))
     order by (select max(b.taken_at) from public.backups b where b.property_id = s.property_id) asc nulls first,
              s.property_id;
end;
$$;
