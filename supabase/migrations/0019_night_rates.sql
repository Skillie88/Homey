-- A price per night by its own date (device schema version 5, packages/core/src/schema.ts MIGRATIONS):
--   bookings.night_rates   the price of each night in the booking currency, fixed when booked, as a JSON
--                          array of whole minor units (one per night); null = rate_minor for every night
--
-- Set only when the nights of a stay have different prices (a season starts or ends during the stay);
-- rate_minor then holds their rounded average. An app without this column posts rate_minor for every
-- night, so the stay's total stays right within a cent per night; the server keeps the stored value
-- when such an app pushes the row without the column (0013). 0001_schema.sql is regenerated with the
-- column for a new database. This file brings a database that already ran the old 0001 to the same
-- state. Safe to run more than once.

alter table public."bookings" add column if not exists "night_rates" text;

-- sync_push only writes whitelisted columns (sync_pull returns whole rows).
update private.sync_tables set cols = cols || 'night_rates'::text
 where table_name = 'bookings' and not ('night_rates' = any (cols));
