-- Simple taxes (device schema version 2, packages/core/src/schema.ts MIGRATIONS):
--   property.input_tax  1 = the tax on purchases is taken off what is owed; null or 0 = off
--   expenses.tax_minor  reclaimable tax inside amount_minor, same currency; null = none
--
-- 0001_schema.sql is regenerated with both columns for a new database. This file brings a database
-- that already ran the old 0001 to the same state. Both columns are nullable, so rows pushed by phones
-- that still run the previous app version stay valid. Safe to run more than once.

alter table public."property" add column if not exists "input_tax" bigint;
alter table public."expenses" add column if not exists "tax_minor" bigint;

-- sync_push only writes whitelisted columns (sync_pull returns whole rows).
update private.sync_tables set cols = cols || 'input_tax'::text
 where table_name = 'property' and not ('input_tax' = any (cols));
update private.sync_tables set cols = cols || 'tax_minor'::text
 where table_name = 'expenses' and not ('tax_minor' = any (cols));
