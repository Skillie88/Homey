-- Product groups (device schema version 3, packages/core/src/schema.ts MIGRATIONS):
--   extra_items.parent_id  the group this product is shown in on the bill screen; null = not in a group
--   extra_items.is_group   1 = a group such as "Soft drinks" (holds products, never sold); null or 0 = a product
--
-- 0001_schema.sql is regenerated with both columns for a new database. This file brings a database
-- that already ran the old 0001 to the same state. Both columns are nullable, so rows pushed by phones
-- that still run the previous app version stay valid (those phones show every product ungrouped).
-- Safe to run more than once.

alter table public."extra_items" add column if not exists "parent_id" text;
alter table public."extra_items" add column if not exists "is_group" bigint;

-- sync_push only writes whitelisted columns (sync_pull returns whole rows).
update private.sync_tables set cols = cols || 'parent_id'::text
 where table_name = 'extra_items' and not ('parent_id' = any (cols));
update private.sync_tables set cols = cols || 'is_group'::text
 where table_name = 'extra_items' and not ('is_group' = any (cols));
