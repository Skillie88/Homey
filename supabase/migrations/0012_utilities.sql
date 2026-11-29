-- Electricity and water in the profit per guest (device schema version 4, packages/core/src/schema.ts MIGRATIONS):
--   property.elec_fixed_minor    electricity contract: fixed price per month, LKR minor units; null = none
--   property.elec_unit_minor     electricity contract: price per kWh, LKR minor units; null = none
--   property.water_fixed_minor   water contract: fixed price per month, LKR minor units; null = none
--   property.water_unit_minor    water contract: price per unit (m³), LKR minor units; null = none
--   bookings.elec_used_milli     electricity the stay used, thousandths of a kWh; null = not entered
--   bookings.water_used_milli    water the stay used, thousandths of a unit; null = not entered
--
-- These only change how the profit figures divide the electricity and water bills over the stays;
-- no ledger row depends on them. 0001_schema.sql is regenerated with the columns for a new database.
-- This file brings a database that already ran the old 0001 to the same state. All columns are
-- nullable, so rows pushed by phones that still run the previous app version stay valid (those
-- phones spread the bills by nights). Safe to run more than once.

alter table public."property" add column if not exists "elec_fixed_minor" bigint;
alter table public."property" add column if not exists "elec_unit_minor" bigint;
alter table public."property" add column if not exists "water_fixed_minor" bigint;
alter table public."property" add column if not exists "water_unit_minor" bigint;
alter table public."bookings" add column if not exists "elec_used_milli" bigint;
alter table public."bookings" add column if not exists "water_used_milli" bigint;

-- sync_push only writes whitelisted columns (sync_pull returns whole rows).
update private.sync_tables set cols = cols || 'elec_fixed_minor'::text
 where table_name = 'property' and not ('elec_fixed_minor' = any (cols));
update private.sync_tables set cols = cols || 'elec_unit_minor'::text
 where table_name = 'property' and not ('elec_unit_minor' = any (cols));
update private.sync_tables set cols = cols || 'water_fixed_minor'::text
 where table_name = 'property' and not ('water_fixed_minor' = any (cols));
update private.sync_tables set cols = cols || 'water_unit_minor'::text
 where table_name = 'property' and not ('water_unit_minor' = any (cols));
update private.sync_tables set cols = cols || 'elec_used_milli'::text
 where table_name = 'bookings' and not ('elec_used_milli' = any (cols));
update private.sync_tables set cols = cols || 'water_used_milli'::text
 where table_name = 'bookings' and not ('water_used_milli' = any (cols));
