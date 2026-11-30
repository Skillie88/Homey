# Cloud plan: database, sync and server functions

Everything here is optional. The app works fully offline on one phone; the Cloud plan adds
multi-device sync, staff logins, backups, booking import and the guesthouse website ("My
website", section 5).

## 1. What runs where

| Piece | Where | Files |
|---|---|---|
| Synced tables (same schema as the phone) | Supabase Postgres | `supabase/migrations/0001_schema.sql` — **generated** from `packages/core/src/schema.ts` |
| Cloud-only tables, helpers, account RPCs | Supabase Postgres | `0002_cloud.sql` |
| Row level security, role → table rules | Supabase Postgres | `0003_rls.sql` |
| `sync_push`, `sync_pull`, export, delete-my-data, backups | Supabase Postgres | `0004_sync.sql` |
| Backup bucket and download policy | Supabase Storage | `0005_storage.sql` |
| Daily backup schedule (pg_cron, pg_net), cron secret, expiry for every property | Supabase Postgres | `0015_daily_backup.sql` |
| Who may link a guesthouse, deleting while a payment runs, staff invitations | Supabase Postgres | `0016_accounts.sql` |
| Whether Cloud is on (`subscriptions.grants_cloud`), the stop date (`cancel_at`) | Supabase Postgres | `0017_cloud_payments.sql` |
| Payment: Checkout, webhook, portal, licence, health | Website | `apps/web/src/lib/billing.ts` (the rules), `src/app/api/stripe/*`, `src/app/api/licence` |
| Guesthouse website: table `sites`, its functions, bucket `site-photos` | Supabase Postgres and Storage | `0008_sites.sql`, `0010_sites_free.sql` (rooms, photo limits), `0014_sites_premium.sql` (plan needed again) |
| Booking import (LLM), daily backup, delete-my-data | Supabase Edge Functions (Deno) | `supabase/functions/*` |
| Sync transport, account calls, iCal polling | App | `apps/mobile/src/lib/cloud.ts` (plain `fetch`, no supabase-js) |
| Session, the one-account rule, sign-out | App | `apps/mobile/src/lib/cloudSession.ts`, `join.ts`, `leave.ts` (section 3a) |
| Merge rules, outbox, iCal parser, import validator | `packages/core` | `sync.ts`, `ical.ts`, `importer.ts` |

`0001_schema.sql` and `supabase/functions/_shared/core/*` are generated; a test fails when they
differ from their sources. After changing `schema.ts` or `importer.ts`:

```bash
npm run gen:postgres -w @homey/core     # supabase/migrations/0001_schema.sql
npm run gen:functions -w @homey/core    # supabase/functions/_shared/core/
```

The generator only emits `create table if not exists`. Adding a **column** to an existing table
later needs a hand-written follow-up migration (`alter table … add column` plus the `private.sync_tables` whitelist) next to the
regenerated file, e.g. `0009_simple_taxes.sql`; the phones add the same column with a step in `MIGRATIONS` (schema.ts).

## 2. Sync protocol

Each device keeps an outbox. `syncOnce()` pushes the outbox in batches, then pulls everything after
its cursor. Both calls are idempotent, so a lost connection is handled by simply trying again.

**`sync_push(property, device, rows)`** — `rows` is `[{table, row}]`.

* append-only table (ledger, folio lines, payments, receipts, voids, stock movements, audit log):
  `insert … on conflict (id) do nothing`. A row that exists is never touched again.
* master data (rooms, guests, bookings, …): inserted, or updated only when
  `(updated_at, updated_by_device)` is strictly newer (last write wins, device id breaks ties).
  On such an update a column whose key is **absent** from the pushed row keeps its stored value, and a
  key that is present, also with `null`, sets it (`0013_sync_keep_unsent.sql`). A phone on an older app
  version does not know newer columns, so its edits leave them as they are, while a newer app (which
  always sends every column, empty ones as `null`) can still clear them. On insert an absent key is NULL,
  so a new column must stay nullable. Older apps also ignore pulled columns they do not know.
* every accepted row gets the next value of one global sequence as `server_seq`.
* skipped without error: rows of another property, unknown tables, tables the caller's role may not write.
* answer: `{accepted, skipped}`.

**`sync_pull(property, device, since, limit)`** → `{rows: [{table, row, seq}], cursor, more}`,
ordered by `server_seq`. The device stores `cursor` and asks again while `more` is true.

These rules are the same as `MemorySyncServer` in `packages/core/src/sync.ts`, which the device test
suite uses, except that it stores pushed rows whole (the same result as long as every device sends
every column); `packages/core/test/pg-sync.test.ts` runs the same scenario against the real functions.

Details worth knowing:

* Pushes for one property are serialised with an advisory lock, so `server_seq` order equals commit
  order per property and a pull cursor can never skip a row that commits late.
* Table and column names used in the SQL come from `private.sync_tables` (generated), never from the request.
* A master-data update can never move or overwrite a row that belongs to another property.
* Append-only is enforced by triggers for every role, including the database owner. The single
  exception is the purge inside `delete_my_data`.
* There are no foreign keys between synced tables: a batch from an offline device may contain a
  child before its parent. `ledger_check(property)` reports the trial balance and unbalanced entries.
* Timestamps are compared as text in `C` collation, exactly like the devices compare them.

### Receipt series

Receipt numbers are gapless per device series. `register_device(property, device_id, name, preferred)`
hands out a series no other device of the property has (A, B, … Z, AA …). Call it before
`joinProperty` on an additional device, and once on the first device with its existing series `A`.

## 3. Roles

One login is a member of a property with a role (`property_members`). The owner invites staff with
`add_member(property, email, role, app_user_id)`. An e-mail that has no account yet is kept as an
invitation (`member_invites`, server only; answer `{user_id: null, invited: true}`): when Supabase
makes that account (the person's first request for a sign-in code), the trigger
`homey_accept_member_invites` on `auth.users` lets them in with the role and app user the owner chose
(`0016_accounts.sql`). Signing in still needs the code sent to that e-mail. The app reuses the app user
of the same name and role (`staffUser`), so adding someone again never makes a second one.

| Tables | Owner | Manager | Staff |
|---|---|---|---|
| property, users, devices, taxes, fx_rates, accounts, rooms, seasonal_rates, channels, bookings, folio_lines, voids, extra_items, inventory_items, stock_movements, ical_feeds, ical_blocks | read | read | read |
| guests | read | read | through sync only, passport fields empty |
| journal_entries, journal_lines, payments, receipts, expenses, recurring_expenses, suppliers, cash_counts, audit_log | read | read | **never** |
| may write | everything | everything except property, users, taxes | only new facts: folio lines and their journal rows, payments, voids, stock movements, audit log, own device |

* Managers receive the ledger because checkout and expenses post to it and a guest's balance is
  computed from it. Profit screens are hidden for managers in the app.
* Staff add extras: their phone posts the charge and pushes it, but never downloads ledger rows.
  Consequence: a staff phone shows the charges of a stay, not a reliable balance. The app should
  hide balances and checkout for staff.
* The same rules apply to direct table reads through RLS. Nobody can write a synced table directly.

## 3a. One account at a time

The account shown, the token sent, the database open and the account a guesthouse is linked to are
always the same one (`apps/mobile/src/lib/cloudSession.ts`):

* A session is written whole: user and token together. (Earlier builds kept, after a sign-in as another account in
  the browser, the previous user beside the new token.)
* **Browser.** The session is the website's own (supabase-js key `sb-<ref>-auth-token`), and each
  account has its own database `u-<user id>`. The page binds itself to the account whose database it
  opened (`bindAccount`); every Cloud call checks that the session is still that account. When it
  changes, here or in another tab (`storage` event), the page reloads and opens that account's own
  database; when it is gone, the website's sign-in page opens. The set-up screen's "Join with a
  Cloud account" lists the guesthouses of the account that is signed in; another account is a
  sign-in on the website.
* **Phone and browser.** Each database remembers the account its guesthouse was claimed or joined
  with (meta `cloud_account`). Signed in as another account, the app syncs nothing, claims nothing and
  the Cloud screen names the linked e-mail. When the server says `not_a_member` to that account itself
  (its Cloud data was deleted, or the owner removed this login), syncing stops.
* **Token refresh.** A refused refresh ends the sign-in (phone: sign in again on the Cloud screen;
  browser: the website's sign-in). A refresh another tab made a moment earlier is used. A token that
  the server finds expired before the device does is refreshed and the call made once more.
* **The demo** (`?example=1`) is never linked to an account and never goes online: `getSession` is
  null there and every Cloud call is refused in `cloudSession.ts`, also while the visitor is signed
  in on the website; the Cloud screen says so, with a button to the visitor's own guesthouse.
* **Signing out** (`signOutHere`, the same from every button). Browser: what is waiting is sent
  first; if everything is then in Cloud, the browser's copy is removed, otherwise it stays (it would
  be the only copy) and the owner is told why before signing out; then the website opens. Phone: the
  data always stays on the phone; only the sign-in, and so syncing, ends.
* **What the owner reads.** A failed call shows one short sentence per known server code
  (`cloudErrorKey`, texts `cloud.err_*`); an unknown one shows a general sentence. The server's own
  text stays in the error's `message` only; there is no screen that shows it.

## 4. Payment and the subscription row

The service fee is paid through Stripe Checkout (a subscription, LKR 600 a month or LKR 6,000 a
year, prices `STRIPE_PRICE_MONTHLY` / `STRIPE_PRICE_YEARLY`). The chain:

```
account page ─ Start Cloud ─▶ /api/stripe/checkout ─▶ Stripe Checkout (card, promotion code)
Stripe ─ signed events ─▶ /api/stripe/webhook ─▶ subscriptions row (one per guesthouse)
row ─▶ private.subscription_allows_push (sync, register_device, website, backup, import)
row ─▶ /api/licence ─▶ signed licence ─▶ app (Cloud screen, sync)
account page ─ Manage payment ─▶ /api/stripe/portal ─▶ Stripe customer portal
```

### Whether Cloud is on: one place

`subscriptions.grants_cloud` (0017), computed by Postgres and never written:
`plan in ('cloud','pro') and status in ('active','trialing','past_due')`. The plan is `cloud` only
for our own price ids; any other price is stored as `free`, so it grants nothing. Every gate reads
this column: `subscription_allows_push`, `backup_candidates`, the import function, `/api/licence`
(`buildLicencePayload` takes it as `grantsCloud`), the account page and the app's website screen.
A database without 0017 has no column: the licence then says Cloud is off (it does not guess).

**Changing a price.** Stripe prices cannot be edited; a new amount is a new price id. Keep the old
id recognised for as long as anyone pays it, or those owners lose Cloud at their next event: today
that means keeping `STRIPE_PRICE_MONTHLY` / `STRIPE_PRICE_YEARLY` and moving subscribers in Stripe
first. There is no list of earlier prices yet.

### Which subscription the row stands for

`billing.ts`, `syncSubscription`. The webhook never copies state out of an event: for every handled
event it reads the subscription from Stripe as it is now. A guesthouse can have more than one
subscription (an old one that ended and a new one; two paid at once by mistake). The row stands for
one of them:

1. An event about the row's own subscription rewrites the row from Stripe.
2. An event about another subscription of the same guesthouse (property id from the subscription's
   metadata, set by our Checkout) replaces the row only when that subscription **outranks** the
   row's one, both read from Stripe at that moment: better standing first (live: `active`,
   `trialing`, `past_due`; fixable: `unpaid`, `incomplete`, `paused` and any status Stripe adds later;
   ended: `canceled`, `incomplete_expired`), then our price over an unknown one, then the newer
   (`created`), then the id. Otherwise the row's own subscription is re-read and written.
3. The row is read before Stripe and written compare-and-swap on `updated_at` (PostgREST: insert
   with `ignore-duplicates`, update filtered on the `updated_at` that was read). A write that finds
   the row changed starts again, so a delivery that read Stripe earlier can never land over a later one.

So every order, replay and delay of the events ends in the same row; Stripe's own event ids and
timestamps are not needed for that. Two live subscriptions for one guesthouse are logged
(`two_live_subscriptions`): the owner pays twice; refund and cancel the other one in the Dashboard.

**Events** (enable all on the endpoint): `checkout.session.completed`, `customer.subscription.created`,
`.updated`, `.deleted`, `invoice.payment_failed`, `invoice.paid` (the last repeats what
`subscription.updated` says; useful, not needed). Events come in the **endpoint's API version**,
chosen when the endpoint was made, not in the version our calls use (pinned in `stripe.ts`:
`2026-11-18.endive`). The handler reads only ids from an event, in every shape: an invoice names its
subscription in `parent.subscription_details` (since 2025-03-31.basil), `invoice.subscription`
(before), or only on its lines. `/api/stripe/health` shows the endpoint's version.

**Answers.** Bad signature: 400. Not a subscription, or an event we do not use: 200, ignored. A
subscription Stripe does not know, or one that names no guesthouse: 200, logged `webhook_ignored`
(it can never match; our Checkout always puts the property in the subscription's metadata, so no
event needs to wait for another). Stripe or the database not answering: 500, logged
`webhook_failed`, and Stripe delivers again for up to three days.

### Checkout and the portal

* Checkout (`/api/stripe/checkout`, owner only): the property id goes in `client_reference_id`, in
  the session's and in the subscription's metadata; the row's Stripe customer is reused, otherwise
  Checkout gets the owner's e-mail address (and makes a customer). Promotion codes are allowed; a
  100 % code still asks for a card (for the renewals). Back to `/<lang>/account?checkout=success&property=…`
  or `?checkout=cancelled`, in the owner's language; the Checkout page itself is in English or the
  browser's language (Stripe has no Sinhala or Tamil).
* **No second Checkout** (409 `already_subscribed`, `checkoutBlocker`) while a subscription of the
  guesthouse is live or fixable: by the row, and by Stripe itself (the row's customer and the
  customers with the owner's e-mail), so a payment whose webhook is late or lost is found too and
  written into the row. The account page then says to use Manage payment, and shows Start Cloud only
  when nothing is open. After paying it looks again every 3 s for a minute until Cloud is on.
* The portal (`/api/stripe/portal`) opens by the row's Stripe customer, so it works after the owner
  changed the e-mail address of their login. Stripe keeps sending receipts to the customer's own
  address, which the owner changes in the portal if "customer information" is enabled there.
* Portal settings this relies on: cancel **at the end of the period** (not immediately), no
  pausing (a paused collection keeps the status `active`, so Cloud would stay on unpaid), switching
  only between our two prices. `/api/stripe/health` checks the first two.

### State by state

| Stripe | Row (`status`, `grants_cloud`) | Server (`subscription_allows_push`) | `/api/licence` | App, Cloud screen | Account page |
|---|---|---|---|---|---|
| never paid | no row | false | plan free | "Cloud is off." Start Cloud | Off, "Not started", Start Cloud |
| paid (also 100 % code) | `active`, true | true | plan cloud, `paidUntil` = period end | "Cloud is on, paid until <period end>." Manage payment | On, "Paid", Paid until, Manage payment |
| renewed | `active`, new period end | true | as above | as above | as above |
| monthly ↔ yearly in the portal | `active`, plan cloud, new period end | true | as above | as above | as above |
| renewal failed, Stripe retrying | `past_due`, true | true | plan cloud, status past_due | "The payment could not be taken; Cloud keeps working while you fix it in Manage payment." | On, "Payment due" (no "Paid until"), the same sentence, Manage payment |
| Stripe gave up, "mark as unpaid" | `unpaid`, false | false | plan free, status unpaid | "The payment could not be taken, so Cloud has stopped; fix it in Manage payment." | Off, "Payment due" (no "Paid until"), the same sentence, Manage payment, no Start Cloud |
| first payment waiting (3-D Secure, slow method) | `incomplete`, false | false | plan free | "Cloud is off." | Off, "Waiting for payment", Manage payment, no Start Cloud |
| stopped "at the end of the period" | `active`, `cancel_at` set, true | true | plan cloud, `stopsAt` | "Cloud is on until <date>, then it stops." | On, "Paid", "Cloud stops on <date> and keeps working until then." |
| period ended, or Stripe gave up with "cancel" | `canceled`, false | false | plan free | "Cloud has stopped." Start Cloud | Off, "Stopped", Start Cloud, Manage payment (invoices) |
| first payment never came (23 h) | `incomplete_expired`, false | false | plan free | "Cloud is off." | Off, "Stopped", Start Cloud |
| price not ours | that status, plan `free`, false | false | plan free | as Cloud off | Off |
| refund, dispute | unchanged (Stripe does not change the subscription) | unchanged | unchanged | unchanged | unchanged: cancel the subscription in the Dashboard if Cloud should stop |

The app shows the licence it holds: online it refreshes it on every sync; offline it keeps working
until the token's `validUntil` (at most 30 days ahead) plus 30 days' grace. The Google Play build
shows no payment sentence and no button (it never shows a way to pay).

**How long `past_due` lasts** is Stripe's setting, not ours: Dashboard → Settings → Billing →
Subscriptions and emails → Manage failed payments (retries for 1 week to 2 months; then cancel the
subscription, mark it unpaid, or leave it past due). "Leave it past due" would keep Cloud on unpaid
for ever; choose cancel or mark unpaid.

### What a refused write looks like

`subscriptions` is written only by the webhook (service key). Without `grants_cloud`:

* `sync_push` fails with HTTP 402, message `subscription_lapsed` (`SubscriptionLapsedError` in the app).
  The outbox keeps the rows; they sync after renewal.
* `sync_pull` and `export_my_data` keep working. Data is never locked in.
* The website: `save_my_site` with `p_publish` true fails with HTTP 403 and the plain message
  "Your own website is now part of the Cloud plan." (`SITE_NEEDS_CLOUD` in the app; a sentence on
  purpose, because app 0.1.2 shows the server's message as it is); saving a draft and taking the
  page offline still work; photo uploads are refused by the Storage policy; `site_page` and
  `published_sites` leave the page out. Nothing is deleted: the page shows again by itself once the
  plan is active again.

The app's own offline licence check (30 days) is separate; this is the server-side gate.

### Tests

`node --experimental-strip-types --test 'apps/web/test/*.test.mjs'` (CI): signed events through the
real Stripe SDK against a fake Stripe API and an in-memory table, in every order (first payment, two
subscriptions, concurrent deliveries, every invoice shape, unknown ids, stop at period end, monthly ↔
yearly, the Checkout guard). `pg-sync.test.ts`: for every plan and status, the row's `grants_cloud`,
the gate, the backup list, `register_device` and the signed licence agree.

## 5. Booking import, backups, deletion

* **Import** (`functions/inbound-email`): a forwarded confirmation e-mail (provider webhook, shared
  secret) or a screenshot / WhatsApp text from the app (user login). Card and passport numbers are
  removed from the text, the model returns strict JSON, `normaliseExtraction` validates it, and one
  `import_drafts` row is stored. It never creates a booking. The app lists drafts
  (`fetchImportDrafts`), the owner confirms, the app calls `createBooking` locally and then
  `resolveImportDraft`. The e-mail body and the image are not stored.
* **Backups** (`functions/daily-backup`, pg_cron job `homey-daily-backup` at 20:30 UTC, set up by
  `0015_daily_backup.sql`): for every property with a live plan and no backup yet that UTC day,
  oldest backup first, `export_my_data` → gzip → bucket `backups/<property>/<YYYY-MM-DD>.json.gz` →
  `take_backup`. Restore points are kept 30 days. Every run also removes older ones of any property,
  including a guesthouse whose plan has ended (`expired_backups`, then `forget_backups` once the files
  are gone), and files older than 31 days that no row names any more. A run starts no new property
  after 100 s, so it answers within the platform's limit; the rest are first the next day.
  **The gate:** the job sends header `x-cron-secret`. The database made that value itself
  (`private.config` key `cron_secret`, readable by no app or API role); nobody sets or sees it. The
  function does not know it either: it asks `cron_secret_ok` (service key only). No header, a wrong
  one, or any error during the check → 403 and nothing is done. The function runs without JWT
  verification, so this is its only gate.
  **Restoring:** the owner can download a restore point only through the Storage API with their own
  login (policy `homey_backups_owner_read`, `0005_storage.sql`). No screen in the app or on the account
  page offers it, and the app cannot read the file: its restore takes only the encrypted `.hbk` file
  from the phone's own backup screen. Putting a restore point back is manual work on the database;
  there is no tool for it and it has not been tested (section 8).
* **Delete my data** (`functions/delete-my-data` → `delete_my_data`): owner only; removes every row
  of the property including the financial tables, the drafts, the inbound address, the invitations,
  the memberships and the backup files; keeps a `deletion_requests` row as evidence and the Stripe
  subscription row as a billing record. The phone keeps its local data.
  **Not while the payment runs** (`0016_accounts.sql`): any status other than `canceled` or
  `incomplete_expired` (`private.subscription_running`) is refused with `subscription_active`
  (HTTP 409); otherwise the owner would lose sight of a payment that goes on. The app and the account
  page say so, with the way to stop it. A payment cancelled "at the end of the period" stays
  `active` in Stripe until then, so deleting waits until that day.
  **Never re-uploaded by itself.** `claim_property(id, p_again default false)`: a guesthouse whose
  data its own owner deleted is refused with `property_deleted` unless `p_again` is true, which the
  app sends only after the owner tapped "Upload to Cloud again" and confirmed; the app also remembers
  the deletion (meta `cloud_deleted_at`) and stops syncing. **Nobody else takes it over:** an id with a
  deletion record of another account, a subscription row, or synced data whose members are gone is
  refused with `property_unavailable` for any other account.
* **Export** (`export_my_data`): the whole property as one JSON document, for portability.
* **My website** (migrations `0008_sites.sql`, `0010_sites_free.sql` and `0014_sites_premium.sql`,
  screen `/website`, page `/<lang>/stay/<slug>`): part of the Cloud plan. It needs a signed-in owner
  or manager of the guesthouse; the app signs in by e-mail code on the screen itself and links the
  guesthouse with `claim_property`. Publishing, adding photos and showing the page need an active
  plan (section 4); saving a draft does not. `site_row` returns the real `plan_active`.
  Table `sites` (server only) holds the design, what the owner typed, the photo paths and the rooms;
  WhatsApp as international digits (`94771234567`, what wa.me wants) and the phone as guests dial it
  (`+94 77 123 4567`), both read by `phoneDigits` in `packages/core/src/sites.ts` with the dialling
  plan of `HOME_COUNTRY` (Sri Lanka, the one place that names the country);
  `save_my_site` (owner or manager) checks every field, gives the address on the first publish (first
  free one of the app's `slugCandidates`, never a reserved one, kept from then on). The rooms are not
  read from the synced table `rooms` (since 0010; it may lag behind the phone): the app sends
  them as `content.rooms` on every save, at most 30, each `{name}` or `{name, rate_minor, currency}`;
  a price is refused while `show_prices` is off. The website reads `site_page` / `published_sites`
  with the secret key; `site_page` returns the content without the rooms and the rooms separately,
  prices only while `show_prices` is on. Photos are JPEGs of at most 1.5 MB in the public bucket
  `site-photos/<property>/` (in the browser resized to 1600 px; on the phone compressed and stripped
  of Exif, not resized: the image picker of SDK 58 cannot). Upload policy: only into the folder of a
  guesthouse the caller owns or manages with an active plan, no sub-folders, `.jpg` only, and at most 20 files per
  guesthouse and 60 per account over all its guesthouses (`private.site_photo_room`), so that
  claiming many guesthouses gives no extra room. Photos removed before they were ever saved are
  deleted by the app at once; the others once the website no longer shows them. A photo added and
  never published (the owner left the screen) is removed the next time My website opens, once it is
  an hour old (`unusedSitePhotos`: not on the saved page, not on the page being edited; younger files
  may be another phone's photo being added). When the store refuses a photo, the app removes every
  file nothing uses and tries once more; at the limit it says “You have the maximum number of
  photos. Remove one to add another.” Taking the website
  offline hides the page; a photo stays reachable at its address until it is deleted. "Delete my
  data" (the `delete-my-data` function, also from the account page) removes the row (trigger) and
  the photos.

### Calendar links (iCal export)

Each room has one link that the owner pastes into Booking.com, Airbnb and Agoda, so those platforms
close the nights already taken (screen *Platform calendars*, block 2; the other direction, reading the
platforms' calendars, is block 1 and needs no Cloud).

* **Reading their calendars** (block 1). Only https links on the platforms' own domains are stored
  or read: `booking.com`, `agoda.com`, Airbnb's country sites listed one by one (`AIRBNB_DOMAINS`
  in `packages/core/src/ical.ts`) and `homesty.app`, each with its subdomains (`calendarLink`). The
  phone fetches the link itself and refuses an answer that a redirect brought from elsewhere. The
  browser app asks the website (`/api/ical`, `apps/web/src/lib/calendarFetch.ts`), which follows
  at most three redirects by hand, checks each one against the same list, connects only to public
  addresses (checked on the address it really connects to), stops after 2 MB and 15 s, and answers
  only with a whole calendar (`BEGIN:VCALENDAR` … `END:VCALENDAR`). Emptying the link removes the
  nights that calendar showed (they would otherwise keep the room, and our link, closed for good).
  A read that fails keeps its English text on the feed (`last_error`, for support and older
  versions); the screen shows the sentence for its code (`cloud.err_calendar_*`, `feedErrorKey`).
* **Reservation or closed night** (`blockKind`, `packages/core/src/ical.ts`). A platform calendar
  has dates and a SUMMARY only. Airbnb writes `Reserved` for a reservation (with the reservation
  link in DESCRIPTION) and `Airbnb (Not available)` for nights the host or Airbnb closed.
  Booking.com writes `CLOSED - Not available` for every taken night, a reservation as well, so its
  nights are never taken for a reservation. Agoda (not confirmed with a real feed): `Booked` or
  `Reserved` and the like count as a reservation, `Blocked` or `Not available` as closed. Anything
  else is "not said". Only a reservation of at most 28 nights (`LONG_STAY_NIGHTS`) becomes a booking
  without a question (`bookingFromBlock` refuses the others unless `deliberate`); every kind blocks
  the room on the calendar, in the double-booking warnings and in the feed the other platforms read.
* **A platform booking that left its calendar** (`listGoneStays`). When a booking of a platform
  was in that platform's calendar (a block matched it) and a later read no longer has it, while the
  booking is still to come, Platform calendars shows it with **Cancel it here** and **Keep it**, and
  Today says how many there are. Nothing is cancelled by itself; *Keep it* (`keepGoneStay`) stops the
  notice for good, and the notice goes by itself when the platform shows the nights again. A direct
  booking that a platform only showed as taken is not reported. A read that fails changes nothing; a
  calendar that comes back without any coming nights while it had some keeps its nights for 24 hours
  (`last_error` `empty_since:…`, "… sent an empty calendar") and only then counts as read.
* **Link.** `<site>/ical/<token>.ics`. `ensure_calendar_link(p_property_id, p_room_id)` (migration
  `0007_calendar_links.sql`, owner or manager, room must have synced) returns the room's token and
  creates it on first use: 64 random hex characters, one per room, the same on every call. Table
  `calendar_links` is server only (RLS on, no policies, no grants to app users). "Delete my data" also
  deletes the property's links. A link cannot be changed yet; anyone who has it can see which nights
  the room is taken, nothing else.
* **Per platform.** The copy of the link that the app hands to a platform ends in that platform's
  channel id (`<token>-<channel id>.ics`). That platform's own bookings and the nights its own calendar closed are
  left out of that copy: read back, they would keep a night closed there after its guest cancelled.
* **Contents.** Served by `apps/web/src/app/ical/[file]/route.ts` with the secret key, built by
  `calendarFeed` in `packages/core/src/ical.ts`. For that one room: bookings that are not cancelled or
  no-show with check-out today or later, plus platform-calendar blocks that are not archived and not
  matched to a booking. Each becomes an all-day event `Not available` with an exclusive end date. No
  guest name, price, channel, booking reference or note. Unknown token or no Supabase: 404.
* **Delay.** The feed is made from what has been synced to the server, so a booking made offline
  reaches it after the next sync. The response may be cached for 5 minutes, and the platforms read
  the link on their own schedule, every few hours (Agoda: "several times a day"); nothing is pushed to
  them. When the subscription lapses, pushes stop and the feed stops showing new bookings; the screen
  says so.
* **Platform limits** (their help pages, November 2026): Booking.com offers calendar sync only for
  properties with at most 20 room types, one unit per room type, and no channel manager or other XML
  connection (Rates & Availability › Sync calendars). Airbnb takes only links ending in `.ics` (Calendar
  › Availability › Connect calendars). Agoda only for a room type with exactly one room (Calendar ›
  Calendar connections).

## 6. Setting up a Supabase project

The steps for a project from scratch.

```bash
supabase link --project-ref <ref>
supabase db push                                   # applies supabase/migrations in order
supabase functions deploy inbound-email --no-verify-jwt   # authenticated by x-inbound-secret or the user's JWT itself
supabase functions deploy daily-backup --no-verify-jwt    # called by pg_cron; checks x-cron-secret with cron_secret_ok
supabase functions deploy delete-my-data
supabase secrets set ANTHROPIC_API_KEY=… INBOUND_WEBHOOK_SECRET=… IMPORT_MODEL=claude-haiku-5-5
```

The daily backup needs no secret from you: `0015_daily_backup.sql` installs `pg_cron` and `pg_net`,
makes the cron secret inside the database and schedules the job.

Then, once, in the SQL editor:

```sql
insert into private.config (key, value) values
  ('data_region', '<region of the project>'),
  ('functions_url', 'https://<project-ref>.supabase.co/functions/v1')
on conflict (key) do update set value = excluded.value;
```

`functions_url` is the base of the project's function URLs, without a trailing `/daily-backup`; the
job adds that. Until it is set the job runs and does nothing. Point the e-mail provider's inbound webhook at
`…/functions/v1/inbound-email` with header `x-inbound-secret`.

**Region.** A Supabase project lives in one region, chosen at creation and not changeable later; the
database, Storage and backups all stay there. Pick the region closest to Sri Lanka that your legal
review accepts (Singapore `ap-southeast-1` or Mumbai `ap-south-1`). Storing guest data outside Sri
Lanka is a cross-border transfer under the PDPA; the booking import additionally sends message text
to the LLM provider. See `docs/05-pdpa.md` for what that requires.

## 7. Running the Postgres test

The test wipes the database it is pointed at. Use a throwaway database and a superuser role:

```bash
pg_ctlcluster 16 main start
su postgres -c "psql -c \"create role homey_test superuser login password 'homey_test'\" -c 'create database homey_test owner homey_test'"
PG_TEST_URL=postgres://homey_test:homey_test@localhost:5432/homey_test npm test -w @homey/core
```

Without `PG_TEST_URL` the test is skipped. `supabase/tests/00_stubs.sql` supplies the few things a
plain Postgres lacks (`auth.users`, `auth.uid()`, the `anon` / `authenticated` / `service_role` roles).
The daily-backup schedule is tested only where the test database has pg_cron, e.g.
`apt-get install postgresql-16-cron`, then `alter system set shared_preload_libraries = 'pg_cron'`,
`alter system set cron.database_name = 'homey_test'` and a restart; `pg_net` is replaced by a stand-in.

## 8. Known limits

* The payment chain (section 4) is tested with signed events against a fake Stripe API, an
  in-memory table and a fake PostgREST, and the SQL rule against real Postgres; it has not yet run
  with a real payment. Not covered by any test: Stripe's real event payloads for this account and
  endpoint version, the live portal settings, the PostgREST answers to the compare-and-swap writes,
  and Stripe's retry settings for failed payments.

* Last write wins is per row, not per field: two devices editing different fields of the same
  booking offline keep the later device's whole row (the earlier change is in the audit log).
* A deterministic ledger row posted by two devices with different content (for example the same
  check-in at two different exchange rates) keeps the first version on the server; the second
  device keeps its own local version. Rare, detectable with `ledger_check`, not yet resolved automatically.
* Receipt and bill photos are not synced (rows carry a local file path only).
* A restore point cannot be put back yet: no button in the app or on the account page, the app
  cannot read the file (it restores only its own `.hbk` file), and no restore has been tested. The
  owner can download the file through the Storage API with their login (section 5).
* The edge functions are not run in CI (no Deno there; `supabase/functions/tsconfig.json` lets tsc
  type-check them, but CI has no step for it). The SQL functions they call are covered by the Postgres
  test. Where the test database has pg_cron, the test also schedules the job and runs its command
  against a stand-in for `pg_net`; CI's `postgres:16` has neither, so there it checks only that the
  migration skips the schedule. The website's photo
  policies are tested against a stand-in for Supabase Storage (tables and path helpers copied from
  Supabase), not against Supabase Storage itself.
* One page per guesthouse, and publishing needs an active plan for that guesthouse. App 0.1.2
  still says the website is free; on publishing without a plan it shows "Could not save: Your own
  website is now part of the Cloud plan.", and on adding a photo Supabase Storage's own refusal
  ("The photo was not added: new row violates row-level security policy"), which the server cannot
  word. It also shows a published page as online while the plan is not active.
