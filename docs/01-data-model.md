# Data model

One SQLite schema on the device (`packages/core/src/schema.ts`), mirrored 1:1 in Postgres for Cloud
(`supabase/migrations`). Conventions:

* `id` – UUID text, generated on the device. Every row carries `property_id`.
* Money – `*_minor` INTEGER in minor units (cents) plus a `currency` code. Base currency is LKR.
* FX rate – `fx_rate_e6` INTEGER = LKR per 1 unit of the foreign currency × 1 000 000 (300.25 → 300250000).
  Stored on **every** foreign-currency ledger line, payment, expense and booking.
* Dates – business dates are `YYYY-MM-DD` text in the property's timezone (Asia/Colombo); timestamps are UTC ISO-8601.
* **A** = append-only (triggers abort UPDATE/DELETE). **M** = master data (last-write-wins + audit log).
* Schema changes: a new database gets the whole schema from `TABLES`. A database made by an older app is
  brought up to `SCHEMA_VERSION` by the steps in `MIGRATIONS` (schema.ts), run by `Db.migrate()` at every
  start: only nullable columns are added, never an old step edited. Every added column also needs a
  hand-written server migration (`alter table … add column if not exists` + the sync whitelist), e.g.
  `0009_simple_taxes.sql`, `0011_product_groups.sql`; a test checks that it exists. Versions: 2 = simple
  taxes (`property.input_tax`, `expenses.tax_minor`), 3 = product groups (`extra_items.parent_id`, `is_group`),
  4 = electricity and water in the profit per guest (`property.elec_fixed_minor`, `elec_unit_minor`,
  `water_fixed_minor`, `water_unit_minor`, `bookings.elec_used_milli`, `water_used_milli`; server:
  `0012_utilities.sql`), 5 = a price per night by its own date (`bookings.night_rates`; server:
  `0019_night_rates.sql`).

## What an update may never do

An owner who updates the app keeps all data and settings exactly as they were; an update only adds.

* Only add nullable columns (a new step in `MIGRATIONS`) and new tables. Never rename or remove a column,
  table, account code or key, `meta` key, secure-store / localStorage / IndexedDB key, or the database file name.
* A default for old rows (NULL) lives in code: every read treats NULL as "not set" (`?? 0`, `=== 1`, `COALESCE`).
* The server gets the same columns, and `sync_push` keeps a column that an older app does not send
  (`0013_sync_keep_unsent.sql`).
* `Db.migrate()` runs in one transaction (a failure leaves the old database untouched), adds columns before
  indexes, and refuses a database from a newer app (`database_newer_than_app`) without changing it.
* An update over the air never runs older JavaScript on newer records: the database is opened and migrated
  only after the first screen is on view (expo-updates falls back to an older version only for a crash
  before it), and a phone that still meets `database_newer_than_app` can fetch the newest version from
  that screen ([06-distribution.md](06-distribution.md), "Never brick a phone, never lose data").
* Every released version gets a fixture made with its own code (`packages/core/test/fixtures/make-fixture.ts`):
  `test/upgrade.test.ts` must pass for all of them before a release.

## Ledger

| Table | Class | Columns (key ones) |
|---|---|---|
| `accounts` | M | `id`, `code` (1000…), `key` (stable system key, e.g. `cash_lkr`), `name` (user override; default comes from i18n by key), `type` asset/liability/equity/revenue/expense, `currency` (fixed for cash accounts, null = multi-currency), `cost_behavior` fixed/variable/null, `channel_id` (platform receivables), `is_money` (cash, bank, card clearing), `archived` |
| `journal_entries` | A | `id`, `entry_date`, `created_at`, `event_type`, `memo`, `source_table`, `source_id`, `reverses_entry_id`, `user_id`, `device_id` |
| `journal_lines` | A | `id`, `entry_id`, `line_no`, `account_id`, `base_minor` (signed LKR: **+ debit / − credit**), `currency`, `txn_minor` (signed, in `currency`), `fx_rate_e6`, dimensions: `booking_id`, `channel_id`, `extra_item_id`, `supplier_id`, `cash_category`, `cash_ref_account_id` |

Invariants (checked by the engine before commit and re-checked by `verifyLedger()`):

1. `SUM(base_minor) = 0` per entry (and therefore for the whole ledger – the trial balance).
2. At least two lines; no zero-only entries.
3. `currency = LKR ⇒ txn_minor = base_minor`.
4. Entries are never changed. A correction is a new entry with `reverses_entry_id` set.

### The two bases

* **Earned (accrual)** = revenue / expense lines grouped by `entry_date`. A three-night stay is three
  entries, one per service date, so each night lands in the month it was stayed.
* **Received / paid (cash)** = lines on money accounts (`is_money = 1`) grouped by `entry_date` and
  `cash_category`:

| `cash_category` | Counts as |
|---|---|
| `guest_receipt`, `deposit_received`, `platform_payout`, `partner_commission` | Received |
| `refund` | Received (negative) |
| `expense_payment`, `supplier_payment`, `stock_purchase`, `commission_payment` | Paid |
| `tip_in`, `tip_payout`, `service_charge_payout`, `pass_through_out`, `tax_payment` | Held for others (shown separately) |
| `owner_drawing`, `owner_capital`, `opening` | Owner |
| `transfer`, `card_settlement`, `cash_count` | Neither (internal movement) |

`cash_ref_account_id` on a payment line points at the expense account being paid, so "paid" can be
broken down by cost category even when the bill was booked a month earlier.

### Sub-ledgers without extra tables

Guest receivable, guest deposit, platform receivable and supplier payable balances are just
`SUM` over `journal_lines` filtered by the dimension (`booking_id`, `channel_id`, `supplier_id`) and
`currency`. Each foreign-currency "bucket" has a transaction balance and an LKR carrying value; when a
bucket is settled the carrying value is relieved pro rata and the difference to the LKR actually
received goes to **FX gain/loss**.

## Property and people

| Table | Class | Columns |
|---|---|---|
| `property` | M | `id`, `name`, `base_currency` (LKR), `tz_offset_min` (330), `default_language`, `receipt_footer`, `service_charge_bps` (0 = off), `locked_through` (period lock), `passport_retention_days`, `created_at`, `input_tax` (1 = tax on purchases is taken off; null/0 = off; schema 2), `elec_fixed_minor` / `elec_unit_minor` (electricity contract: fixed price per month, price per kWh, LKR minor units; null = none; schema 4), `water_fixed_minor` / `water_unit_minor` (water contract, price per unit, usually m³; schema 4) |
| `taxes` | M | `id`, `name`, `rate_bps`, `applies_to` rooms/extras/all, `inclusive` 0/1, `on_service_charge` 0/1, `enabled` (**default 0**), `sort` |
| `users` | M | `id`, `name`, `role` owner/manager/staff, `pin_hash`, `active` |
| `devices` | M | `id`, `name`, `series` (receipt series letter) |
| `fx_rates` | M | `rate_date`, `currency`, `rate_e6`, `source` manual/online |

## Rooms, channels, guests, bookings

| Table | Class | Columns |
|---|---|---|
| `rooms` | M | `id`, `name`, `base_rate_minor`, `currency`, `capacity`, `sort`, `archived` |
| `seasonal_rates` | M | `id`, `room_id` (null = all), `name`, `start_date`, `end_date`, `rate_minor`, `currency` |
| `channels` | M | `id`, `key` (direct, walk_in, whatsapp, booking_com, agoda, airbnb, other), `name`, `kind` direct/ota, `default_commission_bps`, `default_payment_model`, `payout_delay_days`, `ical_url` |
| `guests` | M | `id`, `name`, `country`, `phone`, `email`, `notes`, `language` (receipt language), `passport_enc`, `passport_photo_uri`, `consent_at`, `sensitive_purge_after` |
| `bookings` | M | `id`, `guest_id`, `room_id`, `channel_id`, `booking_ref`, `check_in`, `check_out`, `rate_minor`, `currency`, `fx_rate_e6`, `adults`, `children`, `commission_bps`, `commission_minor` (fixed amount, optional), `payment_model` pay_at_property/platform_collects, `expected_payout_date`, `status` confirmed/checked_in/checked_out/cancelled/no_show, `stay_rev` (bumped when dates/rate are re-posted), `notes`, `elec_used_milli` / `water_used_milli` (what the stay used, thousandths of a kWh / unit; null = not entered; only for the profit per guest, never on the bill or in the books; schema 4), `night_rates` (the price of each night in the booking currency, fixed when booked: a JSON array of whole minor units, one per night; set when the stay is priced by the calendar, `rate_minor` then holds its rounded average; null = `rate_minor` for every night, a price the owner typed or a booking from before schema 5; read strictly by `nightRatesOf`, a list that does not fit the stay or whose average is not `rate_minor` counts as null; schema 5) |
| `ical_blocks` (phase 2) | M | `id`, `channel_id`, `room_id`, `uid`, `start_date`, `end_date`, `summary`, `matched_booking_id` |
| `import_drafts` (phase 2) | M | `id`, `source` email/screenshot/whatsapp, `raw_ref`, `extracted_json`, `status` draft/confirmed/discarded |

## Folio, payments, receipts

| Table | Class | Columns |
|---|---|---|
| `folio_lines` | A | `id`, `booking_id`, `kind` night/extra/ride/discount/fee/service_charge/tax, `service_date`, `extra_item_id`, `description`, `qty_milli`, `unit_price_minor`, `amount_minor`, `currency`, `entry_id`, `created_by`, `created_at` |
| `payments` | A | `id`, `booking_id`, `kind` deposit/settlement/refund/tip/payout/expense/…, `pay_date`, `method` cash/card/bank, `account_id`, `amount_minor`, `currency`, `fx_rate_e6`, `base_minor`, `entry_id` |
| `voids` | A | `id`, `target_table`, `target_id`, `reason`, `reversal_entry_id`, `user_id`, `created_at` |
| `receipts` | A | `id`, `series`, `number` (gapless per series), `kind` receipt/credit_note, `booking_id`, `original_receipt_id`, `language`, `issued_at`, `payload_json` (immutable snapshot of what was printed), `sha256` |
| `sequences` | local | `name`, `next_value` – allocated inside the issuing transaction, so a rollback never burns a number |

A line or payment is "void" when a `voids` row points at it; the original row and its journal entry stay.

## Extras (products) and inventory

What a guest can be charged besides the room is an "extra" in the code and a **product** on screen
("Products and prices").

| Table | Class | Columns |
|---|---|---|
| `extra_items` | M | `id`, `key`, `name`, `icon`, `price_minor`, `currency`, `revenue_account_id`, `kind` simple/ride, `ride_mode` pass_through/we_collect, `ride_commission_minor`, `inventory_item_id`, `stock_qty_milli`, `cogs_account_id`, `est_cost_minor` (for margin on sales that take nothing from stock), `sort`, `archived` (hidden), `parent_id` (the group it is shown in; schema 3), `is_group` (1 = a group; schema 3) |
| `inventory_items` | M | `id`, `name`, `unit`, `low_stock_milli`, `archived` |
| `stock_movements` | A | `id`, `item_id`, `move_date`, `qty_milli` (signed), `value_minor` (signed, LKR), `reason` opening/purchase/sale/count/void, `entry_id`, `ref_table`, `ref_id` |

Stock on hand = `SUM(qty_milli)`, stock value = `SUM(value_minor)`, moving average cost = value ÷ quantity.

**Groups.** A row with `is_group = 1` (for example "Soft drinks") holds the products whose `parent_id`
points at it. One level only: a group has no `parent_id`, a product can only point at a group. A group is
never sold (`addExtra` and `addRide` refuse it), has price 0, no stock link and never appears in the
profit figures; its products sell and report under their own names. The bill screen (`extrasMenu`)
shows a group as one tile when it holds at least one product that is not hidden; a hidden group hides
its products from it without changing their rows, so showing the group again brings them back. A row
from before schema 3 (`parent_id` and `is_group` null), or a product whose group is unknown on this
phone, is a plain product without a group.

**Stock link.** `inventory_item_id` + `stock_qty_milli` (per sale, 1 000 = one piece). A stock item is
sold as one product (`linkStock` unlinks any other). "Keep stock of this" on a new product, or "How many
now?" in the set-up, calls `startStock`: a stock item named after the product, linked, and the quantity
recorded as opening stock with `purchaseStock(paid: 'opening')` at the product's estimated cost.

**Older app versions** (schema 2) sync the same rows and ignore the two columns: they show every product
without groups and a group as a product priced 0. If such a phone changes a grouped product, its push
does not carry `parent_id`, so that product leaves its group; nothing in the books changes.

## Expenses and cash

| Table | Class | Columns |
|---|---|---|
| `suppliers` | M | `id`, `name`, `phone` |
| `expenses` | M (header) | `id`, `expense_date`, `account_id`, `amount_minor`, `currency`, `fx_rate_e6`, `supplier_id`, `memo`, `photo_uri`, `status` draft/posted/void, `recurring_id`, `entry_id`, `tax_minor` (reclaimable tax inside `amount_minor`, null = none; schema 2). The amounts are frozen once `status = posted`; changing a posted expense = void + new. Only the tax part can be corrected (`changeExpenseTax`, an extra entry). |
| `recurring_expenses` | M | `id`, `name`, `account_id`, `amount_minor`, `currency`, `day_of_month`, `active` – the app creates one **draft** expense per month |
| `cash_counts` | A | `id`, `account_id`, `count_date`, `expected_minor`, `counted_minor`, `entry_id` |

## System

| Table | Class | Columns |
|---|---|---|
| `audit_log` | A | `id`, `at`, `user_id`, `device_id`, `action`, `entity`, `entity_id`, `detail_json` (before/after) |
| `meta` | local | key/value: schema version, device id, notice acknowledged, last backup, licence token, sync cursor |
| `sync_outbox` | local | `seq`, `table_name`, `row_id` |

## Cloud-only (Postgres)

`property_members (property_id, user_id, role)`, `subscriptions (property_id, stripe_customer_id, plan, status, current_period_end)`,
`inbound_addresses (property_id, local_part)`, `backups (property_id, taken_at, storage_path)`,
`deletion_requests (property_id, requested_by, requested_at, completed_at)`, `sync_log (property_id, server_seq, table_name, row_id)`.
RLS on every table: a row is visible only to members of its `property_id`; role checks for profit data
are enforced in the app *and* by restricting the report RPCs to owner role.
