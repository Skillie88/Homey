-- GENERATED FILE. Do not edit by hand.
-- Source of truth: packages/core/src/schema.ts (TABLES), schema version 5.
-- Generator:       packages/core/scripts/gen-postgres.ts
-- Regenerate:      npm run gen:postgres -w @homey/core
--
-- Mirrors the device (SQLite) schema 1:1: text ids generated on the device, money as bigint minor
-- units, dates as text. There are no foreign keys between synced tables on purpose: rows arrive in
-- batches from offline devices and a child may legitimately arrive before its parent.

create schema if not exists private;
revoke all on schema private from public;

create sequence if not exists public.homey_server_seq as bigint;

-- Financial rows are never changed or removed. The only exception is the audited
-- "delete my data" purge (delete_my_data), which sets homey.purge for its own transaction.
create or replace function private.append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and coalesce(current_setting('homey.purge', true), '') = 'on' then
    return old;
  end if;
  raise exception 'append-only: % rows cannot be %', tg_table_name, case tg_op when 'DELETE' then 'deleted' else 'changed' end
    using errcode = 'restrict_violation';
end;
$$;

create table if not exists public."property" (
  "id" text primary key,
  "property_id" text not null,
  "name" text not null,
  "base_currency" text not null,
  "tz_offset_min" bigint not null,
  "default_language" text not null,
  "receipt_footer" text,
  "service_charge_bps" bigint not null,
  "locked_through" text,
  "passport_retention_days" bigint not null,
  "created_at" text not null,
  "input_tax" bigint,
  "elec_fixed_minor" bigint,
  "elec_unit_minor" bigint,
  "water_fixed_minor" bigint,
  "water_unit_minor" bigint,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_property_sync" on public."property" ("property_id", "server_seq");
comment on table public."property" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."taxes" (
  "id" text primary key,
  "property_id" text not null,
  "name" text not null,
  "rate_bps" bigint not null,
  "applies_to" text not null,
  "inclusive" bigint not null,
  "on_service_charge" bigint not null,
  "enabled" bigint not null,
  "sort" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_taxes_sync" on public."taxes" ("property_id", "server_seq");
comment on table public."taxes" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."users" (
  "id" text primary key,
  "property_id" text not null,
  "name" text not null,
  "role" text not null,
  "pin_hash" text,
  "active" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_users_sync" on public."users" ("property_id", "server_seq");
comment on table public."users" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."devices" (
  "id" text primary key,
  "property_id" text not null,
  "name" text not null,
  "series" text not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_devices_sync" on public."devices" ("property_id", "server_seq");
comment on table public."devices" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."fx_rates" (
  "id" text primary key,
  "property_id" text not null,
  "rate_date" text not null,
  "currency" text not null,
  "rate_e6" bigint not null,
  "source" text not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_fx_rates_sync" on public."fx_rates" ("property_id", "server_seq");
create index if not exists "idx_fx_rates_currency_rate_date" on public."fx_rates" ("currency", "rate_date");
comment on table public."fx_rates" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."accounts" (
  "id" text primary key,
  "property_id" text not null,
  "code" bigint not null,
  "key" text not null,
  "name" text,
  "type" text not null,
  "currency" text,
  "cost_behavior" text,
  "channel_id" text,
  "is_money" bigint not null,
  "archived" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_accounts_sync" on public."accounts" ("property_id", "server_seq");
create index if not exists "idx_accounts_key" on public."accounts" ("key");
comment on table public."accounts" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."journal_entries" (
  "id" text primary key,
  "property_id" text not null,
  "entry_date" text not null,
  "created_at" text not null,
  "event_type" text not null,
  "memo" text,
  "source_table" text,
  "source_id" text,
  "reverses_entry_id" text,
  "user_id" text not null,
  "device_id" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_journal_entries_sync" on public."journal_entries" ("property_id", "server_seq");
create index if not exists "idx_journal_entries_entry_date" on public."journal_entries" ("entry_date");
create index if not exists "idx_journal_entries_source_table_source_id" on public."journal_entries" ("source_table", "source_id");
create index if not exists "idx_journal_entries_reverses_entry_id" on public."journal_entries" ("reverses_entry_id");
create or replace trigger "journal_entries_append_only" before update or delete on public."journal_entries"
  for each row execute function private.append_only();
comment on table public."journal_entries" is 'Append-only (financial fact). Insert via sync_push only.';

create table if not exists public."journal_lines" (
  "id" text primary key,
  "property_id" text not null,
  "entry_id" text not null,
  "entry_date" text not null,
  "line_no" bigint not null,
  "account_id" text not null,
  "base_minor" bigint not null,
  "currency" text not null,
  "txn_minor" bigint not null,
  "fx_rate_e6" bigint not null,
  "booking_id" text,
  "channel_id" text,
  "extra_item_id" text,
  "supplier_id" text,
  "tax_id" text,
  "cash_category" text,
  "cash_ref_account_id" text,
  "server_seq" bigint not null default nextval('public.homey_server_seq'),
  constraint "journal_lines_check_1" check ("currency" <> 'LKR' or "txn_minor" = "base_minor"),
  constraint "journal_lines_check_2" check ("line_no" >= 1)
);
create index if not exists "idx_journal_lines_sync" on public."journal_lines" ("property_id", "server_seq");
create index if not exists "idx_journal_lines_entry_id" on public."journal_lines" ("entry_id");
create index if not exists "idx_journal_lines_account_id_entry_date" on public."journal_lines" ("account_id", "entry_date");
create index if not exists "idx_journal_lines_entry_date" on public."journal_lines" ("entry_date");
create index if not exists "idx_journal_lines_booking_id" on public."journal_lines" ("booking_id");
create or replace trigger "journal_lines_append_only" before update or delete on public."journal_lines"
  for each row execute function private.append_only();
comment on table public."journal_lines" is 'Append-only (financial fact). Insert via sync_push only.';

create table if not exists public."rooms" (
  "id" text primary key,
  "property_id" text not null,
  "name" text not null,
  "base_rate_minor" bigint not null,
  "currency" text not null,
  "capacity" bigint not null,
  "sort" bigint not null,
  "archived" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_rooms_sync" on public."rooms" ("property_id", "server_seq");
comment on table public."rooms" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."seasonal_rates" (
  "id" text primary key,
  "property_id" text not null,
  "room_id" text,
  "name" text not null,
  "start_date" text not null,
  "end_date" text not null,
  "rate_minor" bigint not null,
  "currency" text not null,
  "archived" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_seasonal_rates_sync" on public."seasonal_rates" ("property_id", "server_seq");
comment on table public."seasonal_rates" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."channels" (
  "id" text primary key,
  "property_id" text not null,
  "key" text not null,
  "name" text not null,
  "kind" text not null,
  "default_commission_bps" bigint not null,
  "default_payment_model" text not null,
  "payout_delay_days" bigint not null,
  "ical_url" text,
  "sort" bigint not null,
  "archived" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_channels_sync" on public."channels" ("property_id", "server_seq");
comment on table public."channels" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."guests" (
  "id" text primary key,
  "property_id" text not null,
  "name" text not null,
  "country" text,
  "phone" text,
  "email" text,
  "notes" text,
  "language" text,
  "passport_enc" text,
  "passport_photo_uri" text,
  "consent_at" text,
  "sensitive_purge_after" text,
  "archived" bigint not null,
  "created_at" text not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_guests_sync" on public."guests" ("property_id", "server_seq");
comment on table public."guests" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."bookings" (
  "id" text primary key,
  "property_id" text not null,
  "guest_id" text not null,
  "room_id" text not null,
  "channel_id" text not null,
  "booking_ref" text,
  "check_in" text not null,
  "check_out" text not null,
  "rate_minor" bigint not null,
  "currency" text not null,
  "fx_rate_e6" bigint not null,
  "adults" bigint not null,
  "children" bigint not null,
  "commission_bps" bigint not null,
  "commission_minor" bigint,
  "payment_model" text not null,
  "expected_payout_date" text,
  "status" text not null,
  "stay_rev" bigint not null,
  "notes" text,
  "created_at" text not null,
  "elec_used_milli" bigint,
  "water_used_milli" bigint,
  "night_rates" text,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_bookings_sync" on public."bookings" ("property_id", "server_seq");
create index if not exists "idx_bookings_room_id_check_in" on public."bookings" ("room_id", "check_in");
create index if not exists "idx_bookings_status" on public."bookings" ("status");
create index if not exists "idx_bookings_guest_id" on public."bookings" ("guest_id");
comment on table public."bookings" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."folio_lines" (
  "id" text primary key,
  "property_id" text not null,
  "booking_id" text,
  "kind" text not null,
  "service_date" text not null,
  "extra_item_id" text,
  "description" text,
  "qty_milli" bigint not null,
  "unit_price_minor" bigint not null,
  "amount_minor" bigint not null,
  "sc_minor" bigint not null,
  "tax_minor" bigint not null,
  "gross_minor" bigint not null,
  "currency" text not null,
  "entry_id" text not null,
  "user_id" text not null,
  "created_at" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_folio_lines_sync" on public."folio_lines" ("property_id", "server_seq");
create index if not exists "idx_folio_lines_booking_id" on public."folio_lines" ("booking_id");
create index if not exists "idx_folio_lines_service_date" on public."folio_lines" ("service_date");
create or replace trigger "folio_lines_append_only" before update or delete on public."folio_lines"
  for each row execute function private.append_only();
comment on table public."folio_lines" is 'Append-only (financial fact). Insert via sync_push only.';

create table if not exists public."payments" (
  "id" text primary key,
  "property_id" text not null,
  "booking_id" text,
  "kind" text not null,
  "pay_date" text not null,
  "method" text not null,
  "account_id" text not null,
  "amount_minor" bigint not null,
  "currency" text not null,
  "fx_rate_e6" bigint not null,
  "base_minor" bigint not null,
  "entry_id" text not null,
  "ref_table" text,
  "ref_id" text,
  "user_id" text not null,
  "created_at" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_payments_sync" on public."payments" ("property_id", "server_seq");
create index if not exists "idx_payments_booking_id" on public."payments" ("booking_id");
create index if not exists "idx_payments_pay_date" on public."payments" ("pay_date");
create or replace trigger "payments_append_only" before update or delete on public."payments"
  for each row execute function private.append_only();
comment on table public."payments" is 'Append-only (financial fact). Insert via sync_push only.';

create table if not exists public."voids" (
  "id" text primary key,
  "property_id" text not null,
  "target_table" text not null,
  "target_id" text not null,
  "reason" text not null,
  "reversal_entry_id" text,
  "user_id" text not null,
  "created_at" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_voids_sync" on public."voids" ("property_id", "server_seq");
create index if not exists "idx_voids_target_table_target_id" on public."voids" ("target_table", "target_id");
create or replace trigger "voids_append_only" before update or delete on public."voids"
  for each row execute function private.append_only();
comment on table public."voids" is 'Append-only (financial fact). Insert via sync_push only.';

create table if not exists public."receipts" (
  "id" text primary key,
  "property_id" text not null,
  "series" text not null,
  "number" bigint not null,
  "kind" text not null,
  "booking_id" text,
  "original_receipt_id" text,
  "language" text not null,
  "issued_at" text not null,
  "payload_json" text not null,
  "sha256" text not null,
  "user_id" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq'),
  unique ("property_id", "series", "number"),
  constraint "receipts_check_1" check ("number" >= 1),
  constraint "receipts_check_2" check ("kind" in ('receipt', 'credit_note'))
);
create index if not exists "idx_receipts_sync" on public."receipts" ("property_id", "server_seq");
create index if not exists "idx_receipts_booking_id" on public."receipts" ("booking_id");
create or replace trigger "receipts_append_only" before update or delete on public."receipts"
  for each row execute function private.append_only();
comment on table public."receipts" is 'Append-only (financial fact). Insert via sync_push only.';

create table if not exists public."extra_items" (
  "id" text primary key,
  "property_id" text not null,
  "key" text,
  "name" text not null,
  "icon" text not null,
  "price_minor" bigint not null,
  "currency" text not null,
  "revenue_account_id" text not null,
  "kind" text not null,
  "ride_mode" text,
  "ride_commission_minor" bigint not null,
  "inventory_item_id" text,
  "stock_qty_milli" bigint not null,
  "cogs_account_id" text,
  "est_cost_minor" bigint not null,
  "sort" bigint not null,
  "archived" bigint not null,
  "parent_id" text,
  "is_group" bigint,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_extra_items_sync" on public."extra_items" ("property_id", "server_seq");
comment on table public."extra_items" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."inventory_items" (
  "id" text primary key,
  "property_id" text not null,
  "name" text not null,
  "unit" text not null,
  "low_stock_milli" bigint not null,
  "archived" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_inventory_items_sync" on public."inventory_items" ("property_id", "server_seq");
comment on table public."inventory_items" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."stock_movements" (
  "id" text primary key,
  "property_id" text not null,
  "item_id" text not null,
  "move_date" text not null,
  "qty_milli" bigint not null,
  "value_minor" bigint not null,
  "reason" text not null,
  "entry_id" text,
  "ref_table" text,
  "ref_id" text,
  "created_at" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_stock_movements_sync" on public."stock_movements" ("property_id", "server_seq");
create index if not exists "idx_stock_movements_item_id" on public."stock_movements" ("item_id");
create or replace trigger "stock_movements_append_only" before update or delete on public."stock_movements"
  for each row execute function private.append_only();
comment on table public."stock_movements" is 'Append-only (financial fact). Insert via sync_push only.';

create table if not exists public."suppliers" (
  "id" text primary key,
  "property_id" text not null,
  "name" text not null,
  "phone" text,
  "archived" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_suppliers_sync" on public."suppliers" ("property_id", "server_seq");
comment on table public."suppliers" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."expenses" (
  "id" text primary key,
  "property_id" text not null,
  "expense_date" text not null,
  "account_id" text not null,
  "amount_minor" bigint not null,
  "currency" text not null,
  "fx_rate_e6" bigint not null,
  "supplier_id" text,
  "memo" text,
  "photo_uri" text,
  "status" text not null,
  "recurring_id" text,
  "period" text,
  "entry_id" text,
  "created_at" text not null,
  "tax_minor" bigint,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_expenses_sync" on public."expenses" ("property_id", "server_seq");
create index if not exists "idx_expenses_status_expense_date" on public."expenses" ("status", "expense_date");
comment on table public."expenses" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."recurring_expenses" (
  "id" text primary key,
  "property_id" text not null,
  "name" text not null,
  "account_id" text not null,
  "amount_minor" bigint not null,
  "currency" text not null,
  "day_of_month" bigint not null,
  "active" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_recurring_expenses_sync" on public."recurring_expenses" ("property_id", "server_seq");
comment on table public."recurring_expenses" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."cash_counts" (
  "id" text primary key,
  "property_id" text not null,
  "account_id" text not null,
  "count_date" text not null,
  "expected_minor" bigint not null,
  "counted_minor" bigint not null,
  "entry_id" text,
  "user_id" text not null,
  "created_at" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_cash_counts_sync" on public."cash_counts" ("property_id", "server_seq");
create or replace trigger "cash_counts_append_only" before update or delete on public."cash_counts"
  for each row execute function private.append_only();
comment on table public."cash_counts" is 'Append-only (financial fact). Insert via sync_push only.';

create table if not exists public."audit_log" (
  "id" text primary key,
  "property_id" text not null,
  "at" text not null,
  "user_id" text not null,
  "device_id" text not null,
  "action" text not null,
  "entity" text not null,
  "entity_id" text,
  "detail_json" text,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_audit_log_sync" on public."audit_log" ("property_id", "server_seq");
create index if not exists "idx_audit_log_at" on public."audit_log" ("at");
create index if not exists "idx_audit_log_entity_entity_id" on public."audit_log" ("entity", "entity_id");
create or replace trigger "audit_log_append_only" before update or delete on public."audit_log"
  for each row execute function private.append_only();
comment on table public."audit_log" is 'Append-only (financial fact). Insert via sync_push only.';

create table if not exists public."ical_feeds" (
  "id" text primary key,
  "property_id" text not null,
  "channel_id" text not null,
  "room_id" text not null,
  "url" text not null,
  "last_fetched_at" text,
  "last_error" text,
  "archived" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_ical_feeds_sync" on public."ical_feeds" ("property_id", "server_seq");
comment on table public."ical_feeds" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

create table if not exists public."ical_blocks" (
  "id" text primary key,
  "property_id" text not null,
  "channel_id" text not null,
  "room_id" text not null,
  "uid" text not null,
  "start_date" text not null,
  "end_date" text not null,
  "summary" text,
  "matched_booking_id" text,
  "archived" bigint not null,
  "updated_at" text not null,
  "updated_by_device" text not null,
  "server_seq" bigint not null default nextval('public.homey_server_seq')
);
create index if not exists "idx_ical_blocks_sync" on public."ical_blocks" ("property_id", "server_seq");
create index if not exists "idx_ical_blocks_room_id_start_date" on public."ical_blocks" ("room_id", "start_date");
comment on table public."ical_blocks" is 'Master data, last-write-wins on (updated_at, updated_by_device). Write via sync_push only.';

-- Whitelist used by sync_push / sync_pull to build SQL: table and column names never come from the client.
-- pull_roles / push_roles / staff_masked are set in 0003_rls.sql; a table added later is owner/manager-only until decided.
create table if not exists private.sync_tables (
  table_name text primary key,
  kind text not null check (kind in ('A', 'M')),
  cols text[] not null,
  ord int not null,
  pull_roles text[] not null default '{owner,manager}',
  push_roles text[] not null default '{owner,manager}',
  staff_masked text[] not null default '{}'
);
insert into private.sync_tables (table_name, kind, cols, ord) values
  ('property', 'M', array['id', 'property_id', 'name', 'base_currency', 'tz_offset_min', 'default_language', 'receipt_footer', 'service_charge_bps', 'locked_through', 'passport_retention_days', 'created_at', 'input_tax', 'elec_fixed_minor', 'elec_unit_minor', 'water_fixed_minor', 'water_unit_minor', 'updated_at', 'updated_by_device'], 1),
  ('taxes', 'M', array['id', 'property_id', 'name', 'rate_bps', 'applies_to', 'inclusive', 'on_service_charge', 'enabled', 'sort', 'updated_at', 'updated_by_device'], 2),
  ('users', 'M', array['id', 'property_id', 'name', 'role', 'pin_hash', 'active', 'updated_at', 'updated_by_device'], 3),
  ('devices', 'M', array['id', 'property_id', 'name', 'series', 'updated_at', 'updated_by_device'], 4),
  ('fx_rates', 'M', array['id', 'property_id', 'rate_date', 'currency', 'rate_e6', 'source', 'updated_at', 'updated_by_device'], 5),
  ('accounts', 'M', array['id', 'property_id', 'code', 'key', 'name', 'type', 'currency', 'cost_behavior', 'channel_id', 'is_money', 'archived', 'updated_at', 'updated_by_device'], 6),
  ('journal_entries', 'A', array['id', 'property_id', 'entry_date', 'created_at', 'event_type', 'memo', 'source_table', 'source_id', 'reverses_entry_id', 'user_id', 'device_id'], 7),
  ('journal_lines', 'A', array['id', 'property_id', 'entry_id', 'entry_date', 'line_no', 'account_id', 'base_minor', 'currency', 'txn_minor', 'fx_rate_e6', 'booking_id', 'channel_id', 'extra_item_id', 'supplier_id', 'tax_id', 'cash_category', 'cash_ref_account_id'], 8),
  ('rooms', 'M', array['id', 'property_id', 'name', 'base_rate_minor', 'currency', 'capacity', 'sort', 'archived', 'updated_at', 'updated_by_device'], 9),
  ('seasonal_rates', 'M', array['id', 'property_id', 'room_id', 'name', 'start_date', 'end_date', 'rate_minor', 'currency', 'archived', 'updated_at', 'updated_by_device'], 10),
  ('channels', 'M', array['id', 'property_id', 'key', 'name', 'kind', 'default_commission_bps', 'default_payment_model', 'payout_delay_days', 'ical_url', 'sort', 'archived', 'updated_at', 'updated_by_device'], 11),
  ('guests', 'M', array['id', 'property_id', 'name', 'country', 'phone', 'email', 'notes', 'language', 'passport_enc', 'passport_photo_uri', 'consent_at', 'sensitive_purge_after', 'archived', 'created_at', 'updated_at', 'updated_by_device'], 12),
  ('bookings', 'M', array['id', 'property_id', 'guest_id', 'room_id', 'channel_id', 'booking_ref', 'check_in', 'check_out', 'rate_minor', 'currency', 'fx_rate_e6', 'adults', 'children', 'commission_bps', 'commission_minor', 'payment_model', 'expected_payout_date', 'status', 'stay_rev', 'notes', 'created_at', 'elec_used_milli', 'water_used_milli', 'night_rates', 'updated_at', 'updated_by_device'], 13),
  ('folio_lines', 'A', array['id', 'property_id', 'booking_id', 'kind', 'service_date', 'extra_item_id', 'description', 'qty_milli', 'unit_price_minor', 'amount_minor', 'sc_minor', 'tax_minor', 'gross_minor', 'currency', 'entry_id', 'user_id', 'created_at'], 14),
  ('payments', 'A', array['id', 'property_id', 'booking_id', 'kind', 'pay_date', 'method', 'account_id', 'amount_minor', 'currency', 'fx_rate_e6', 'base_minor', 'entry_id', 'ref_table', 'ref_id', 'user_id', 'created_at'], 15),
  ('voids', 'A', array['id', 'property_id', 'target_table', 'target_id', 'reason', 'reversal_entry_id', 'user_id', 'created_at'], 16),
  ('receipts', 'A', array['id', 'property_id', 'series', 'number', 'kind', 'booking_id', 'original_receipt_id', 'language', 'issued_at', 'payload_json', 'sha256', 'user_id'], 17),
  ('extra_items', 'M', array['id', 'property_id', 'key', 'name', 'icon', 'price_minor', 'currency', 'revenue_account_id', 'kind', 'ride_mode', 'ride_commission_minor', 'inventory_item_id', 'stock_qty_milli', 'cogs_account_id', 'est_cost_minor', 'sort', 'archived', 'parent_id', 'is_group', 'updated_at', 'updated_by_device'], 18),
  ('inventory_items', 'M', array['id', 'property_id', 'name', 'unit', 'low_stock_milli', 'archived', 'updated_at', 'updated_by_device'], 19),
  ('stock_movements', 'A', array['id', 'property_id', 'item_id', 'move_date', 'qty_milli', 'value_minor', 'reason', 'entry_id', 'ref_table', 'ref_id', 'created_at'], 20),
  ('suppliers', 'M', array['id', 'property_id', 'name', 'phone', 'archived', 'updated_at', 'updated_by_device'], 21),
  ('expenses', 'M', array['id', 'property_id', 'expense_date', 'account_id', 'amount_minor', 'currency', 'fx_rate_e6', 'supplier_id', 'memo', 'photo_uri', 'status', 'recurring_id', 'period', 'entry_id', 'created_at', 'tax_minor', 'updated_at', 'updated_by_device'], 22),
  ('recurring_expenses', 'M', array['id', 'property_id', 'name', 'account_id', 'amount_minor', 'currency', 'day_of_month', 'active', 'updated_at', 'updated_by_device'], 23),
  ('cash_counts', 'A', array['id', 'property_id', 'account_id', 'count_date', 'expected_minor', 'counted_minor', 'entry_id', 'user_id', 'created_at'], 24),
  ('audit_log', 'A', array['id', 'property_id', 'at', 'user_id', 'device_id', 'action', 'entity', 'entity_id', 'detail_json'], 25),
  ('ical_feeds', 'M', array['id', 'property_id', 'channel_id', 'room_id', 'url', 'last_fetched_at', 'last_error', 'archived', 'updated_at', 'updated_by_device'], 26),
  ('ical_blocks', 'M', array['id', 'property_id', 'channel_id', 'room_id', 'uid', 'start_date', 'end_date', 'summary', 'matched_booking_id', 'archived', 'updated_at', 'updated_by_device'], 27)
on conflict (table_name) do update set kind = excluded.kind, cols = excluded.cols, ord = excluded.ord;
