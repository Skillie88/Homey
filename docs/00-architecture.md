# Homesty – architecture and stack decisions

> Working name **Homesty** (taken from the repository). The display name, Android `applicationId`
> and website domain live in one place each (`apps/mobile/app.config.ts`, `apps/web/src/config.ts`).
> The `applicationId` and signing key become permanent the moment the first public APK ships
> (they are what gets registered under Android developer verification), so fix them before launch.

## 1. Stack (your suggestion, with three changes)

| Layer | Choice | Why |
|---|---|---|
| App | Expo SDK 58 / React Native 0.88 / TypeScript, Expo Router, Hermes | As suggested. New architecture, per-ABI APKs keep each download well under 30 MB. |
| Local DB | `expo-sqlite` built with **SQLCipher**, key in Android Keystore (`expo-secure-store`) | Encrypted at rest; no extra native module. |
| Domain | `packages/core` – pure TypeScript, **synchronous**, driver-agnostic SQL | Same code runs on device (expo-sqlite sync API), in Node tests (`node:sqlite`) and in the browser (sql.js) for the demo and for the app after signing in on the website. |
| Cloud | Supabase (Postgres, Auth, Storage, RLS per property, Edge Functions) | As suggested. |
| Sync | **Own outbox pattern**, not PowerSync | See §3. |
| Web | Next.js on Vercel: marketing + APK download + update manifest + Stripe + the app in the browser (`/app`) | As requested (Vercel, Stripe, React). |
| Billing | Stripe Checkout + Customer Portal; webhook writes `subscriptions`; app holds a signed licence token | Tolerates 30 days offline. |
| Tests | Vitest; ledger tests run against real SQLite with the production schema | Every event mapping and every acceptance test asserts trial balance = 0. |

### Challenges to the suggested stack

1. **Synchronous core instead of async.** A ledger write is 5–30 small statements. Running them
   synchronously inside one `BEGIN IMMEDIATE … COMMIT` on the JS thread takes a few milliseconds on a
   2 GB phone and removes a whole class of bugs (interleaved async transactions, half-posted entries).
   React screens read through a `useQuery` hook invalidated by a global data-version counter.
2. **Outbox sync instead of PowerSync.** The ledger is append-only and every row has a client-generated
   UUID, so sync is "send rows I created, fetch rows I have not seen". PowerSync would add a second
   hosted service, a per-property cost, its own SQLite build (which conflicts with SQLCipher) and
   sync rules to maintain. The outbox is ~300 lines, runs entirely on Supabase RPCs and is covered by
   acceptance test 8.
3. **Deterministic IDs for "must happen once" facts.** Room-night charges, default accounts, default
   channels and commission entries use UUIDv5 derived from their natural key
   (`booking + service date + revision`). If two offline devices check in the same booking, both
   generate the *same* rows and the server keeps one. No duplicates by construction.

## 2. Repository layout

```
docs/                 design documents (this folder)
packages/core/        domain: money, ledger, events, reports, receipts, backup, sync, i18n strings
apps/mobile/          Expo Android app
apps/web/             Next.js site on Vercel (download, updates, Stripe, licence, the app in the browser)
supabase/             SQL migrations (schema, RLS, sync RPCs), edge functions
.github/workflows/    CI: typecheck, tests, release APK + SHA-256
```

## 3. Sync design (Cloud plan)

Tables fall into two classes:

* **Append-only** (`journal_entries`, `journal_lines`, `folio_lines`, `payments`, `receipts`, `voids`,
  `stock_movements`, `cash_counts`, `audit_log`): insert-only everywhere, enforced by triggers on the
  device *and* in Postgres. Server merge is `INSERT … ON CONFLICT (id) DO NOTHING`. Two devices can
  never conflict on money.
* **Master data** (`rooms`, `guests`, `bookings`, `extra_items`, `expenses` headers, …): last-write-wins
  per row on `updated_at` (ties broken by `device_id`), every change also lands in `audit_log`, so an
  overwritten value is never lost, only superseded.

Flow: each local write adds `(table, row id)` to `sync_outbox` in the same transaction. Push sends
batches to `sync_push`; the server stamps each accepted row with a monotonically increasing
`server_seq`. Pull asks `sync_pull(since_seq)`. Both are idempotent, so a dropped connection mid-batch
is harmless: re-sending produces no duplicates and no gaps.

Every typed number is read by one rule (`readNumber`, `packages/core/src/money.ts`), with a ceiling per
kind of number, far above anything real: an amount at most 100,000,000 of its currency (`MAX_AMOUNT`, still
exact for a year of nights with service charge and tax), an exchange rate 10,000, stock and meter readings a
million units, pieces a million, people 99, a stay 365 nights; above it the field says “This number is too
large.”. Money arithmetic refuses a result beyond what JavaScript holds exactly, and a journal line above
`MAX_LINE_MINOR` (LKR 100 billion) is refused (`number_too_large`), so an overflow is never posted.

Receipt numbers are gapless **per device series** (`A-000123`, `B-000045`): a single global gapless
sequence is impossible offline, and a per-device series is what auditors accept for multi-till setups.

## 4. Security

* Exchange rates: the website collects one rate per day for USD and EUR (`apps/web/src/lib/rates.ts`,
  table `fx_daily`, daily Vercel Cron plus on demand) and hands the history out at `/api/rates`. The
  app stores the days it misses (`importOnlineRates`); a rate typed by the owner wins for its day.
  Every transaction still stores the rate it used, so later rate changes never touch the books.
* SQLCipher database, 256-bit random key generated on first launch, stored in Android Keystore.
* App lock: PIN (salted scrypt hash in secure store) or biometric; auto-lock after 2 minutes in background.
* Passport number / photo: separately encrypted column, explicit consent text, auto-delete after the
  configured retention period (default 90 days after checkout), never included in exports or LLM calls.
* Backup file: JSON → gzip → AES-256-GCM, key from passphrase via scrypt (N=2^15). Authenticated, so a
  corrupted or tampered file fails loudly instead of restoring garbage. Besides every table it carries the
  local settings an owner would miss (`BACKUP_META_KEYS`: identity, app language, notice read, the currency
  they price in, the “Finish setting up” list, the calendar offer answered, the website published), not
  this phone's own state (sync, cloud sign-in, reminders, a half-typed checkout). A restore writes back every
  key in the file, so an older app keeps a setting from a newer app of the same schema unread and restores
  the rest; a newer schema is refused whole.
* No hard deletes on financial tables – SQLite triggers abort `UPDATE`/`DELETE`.

## 5. Distribution

* Release APKs (arm64-v8a, armeabi-v7a) built in CI, signed with the upload keystore from secrets.
* CI publishes `SHA256SUMS` next to each APK; the website lists them at `/api/checksums` (footer link).
* `GET /api/update?versionCode=N` returns `{latest, url, sha256, mandatory, notes}`. The app checks on
  launch when online, downloads the APK, **verifies the SHA-256 before** handing it to the package
  installer.
* Android developer verification: package name + signing-key registration, see `docs/06-distribution.md`.

## 6. Performance budget (Android 8, 2 GB RAM)

* Hermes bytecode, no heavy UI kit, no chart library (bars are plain views), lists virtualised.
* Dashboard month query set < 50 ms at 10 000 journal lines (indexes on `entry_date`, `account_id`, `booking_id`).
* Fonts: Noto Sans Sinhala + Tamil regular/bold only (≈ 600 KB total).
