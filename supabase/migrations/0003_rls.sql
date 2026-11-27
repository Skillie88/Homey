-- Row level security and privileges.
--
-- Rule 1: nobody writes a synced table directly. All writes go through sync_push (0004_sync.sql),
--         which applies the merge rules and keeps append-only tables append-only.
-- Rule 2: a row is visible only to members of its property.
-- Rule 3: what a role may see is decided per table:
--
--   table                      owner  manager  staff   why
--   -------------------------  -----  -------  -----   -----------------------------------------------
--   property, users, devices     ✓      ✓       ✓      needed to run the app (users.pin_hash masked for staff)
--   taxes, fx_rates, accounts    ✓      ✓       ✓      needed to price an extra correctly
--   rooms, seasonal_rates        ✓      ✓       ✓
--   channels, bookings           ✓      ✓       ✓      "today's guests"
--   guests                       ✓      ✓      (✓)     staff get it through sync_pull only, passport fields masked
--   folio_lines, voids           ✓      ✓       ✓      the charges staff add and see
--   extra_items                  ✓      ✓       ✓
--   inventory_items              ✓      ✓       ✓
--   stock_movements              ✓      ✓       ✓      stock level and average cost for stock-linked extras
--   ical_feeds, ical_blocks      ✓      ✓       ✓      occupied dates on the calendar
--   journal_entries/_lines       ✓      ✓       ✗      the ledger: money and profit
--   payments, receipts           ✓      ✓       ✗
--   expenses, recurring_expenses ✓      ✓       ✗
--   suppliers, cash_counts       ✓      ✓       ✗
--   audit_log                    ✓      ✓       ✗
--
-- Managers get the ledger because checkout and expenses post to it and the guest's balance is
-- computed from it; the profit screens are hidden for them in the app (role check on the device).
-- Staff devices PUSH the journal rows of the extras they add (push_roles) but never PULL ledger rows.
-- Staff may push only append-only facts and their own device row, never master data, so a masked
-- guest row can not travel back and overwrite the real one.

update private.sync_tables
   set pull_roles = '{owner,manager,staff}'
 where table_name in ('property', 'users', 'devices', 'taxes', 'fx_rates', 'accounts', 'rooms', 'seasonal_rates',
                      'channels', 'guests', 'bookings', 'folio_lines', 'voids', 'extra_items', 'inventory_items',
                      'stock_movements', 'ical_feeds', 'ical_blocks');

update private.sync_tables
   set push_roles = '{owner,manager,staff}'
 where table_name in ('devices', 'journal_entries', 'journal_lines', 'folio_lines', 'payments', 'voids',
                      'stock_movements', 'audit_log');

-- Managers run the day-to-day but do not change the property, its users or its tax set-up.
update private.sync_tables set push_roles = '{owner}' where table_name in ('property', 'users', 'taxes');

update private.sync_tables set staff_masked = '{passport_enc,passport_photo_uri}' where table_name = 'guests';
update private.sync_tables set staff_masked = '{pin_hash}' where table_name = 'users';

do $$
declare
  t record;
begin
  for t in select table_name, pull_roles, staff_masked from private.sync_tables loop
    execute format('alter table public.%I enable row level security', t.table_name);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t.table_name);
    execute format('grant select on public.%I to authenticated, service_role', t.table_name);
    execute format('drop policy if exists member_select on public.%I', t.table_name);
    if 'staff' = any (t.pull_roles) and cardinality(t.staff_masked) = 0 then
      execute format(
        'create policy member_select on public.%I for select to authenticated using (property_id in (select private.my_property_ids()))',
        t.table_name);
    else
      -- Ledger tables, and tables with masked columns (RLS cannot mask a column): owner / manager only.
      execute format(
        'create policy member_select on public.%I for select to authenticated using (property_id in (select private.my_property_ids(array[''owner'', ''manager''])))',
        t.table_name);
    end if;
  end loop;
end $$;

revoke all on sequence public.homey_server_seq from public, anon, authenticated;
revoke all on private.sync_tables, private.config from public, anon, authenticated;

-- Cloud-only tables.
alter table public.property_members enable row level security;
alter table public.subscriptions enable row level security;
alter table public.inbound_addresses enable row level security;
alter table public.import_drafts enable row level security;
alter table public.backups enable row level security;
alter table public.deletion_requests enable row level security;

revoke all on public.property_members, public.subscriptions, public.inbound_addresses, public.import_drafts,
              public.backups, public.deletion_requests
  from public, anon, authenticated;
grant select on public.property_members, public.subscriptions, public.inbound_addresses, public.import_drafts,
                public.backups, public.deletion_requests
  to authenticated;
-- The service key (Stripe webhook, inbound-email and backup functions) writes these; it bypasses RLS.
grant select, insert, update, delete on public.subscriptions, public.import_drafts, public.backups to service_role;
grant select on public.property_members, public.inbound_addresses, public.deletion_requests to service_role;

drop policy if exists members_select on public.property_members;
create policy members_select on public.property_members for select to authenticated
  using (user_id = (select auth.uid()) or property_id in (select private.my_property_ids(array['owner'])));

drop policy if exists subscription_select on public.subscriptions;
create policy subscription_select on public.subscriptions for select to authenticated
  using (property_id in (select private.my_property_ids()));

drop policy if exists inbound_select on public.inbound_addresses;
create policy inbound_select on public.inbound_addresses for select to authenticated
  using (property_id in (select private.my_property_ids(array['owner', 'manager'])));

drop policy if exists drafts_select on public.import_drafts;
create policy drafts_select on public.import_drafts for select to authenticated
  using (property_id in (select private.my_property_ids(array['owner', 'manager'])));

drop policy if exists backups_select on public.backups;
create policy backups_select on public.backups for select to authenticated
  using (property_id in (select private.my_property_ids(array['owner'])));

drop policy if exists deletion_select on public.deletion_requests;
create policy deletion_select on public.deletion_requests for select to authenticated
  using (requested_by = (select auth.uid()));
