# Homesty – bookkeeping for Sri Lankan guesthouses and homestays

Offline-first Android app that answers one question for the owner: **what did I earn this month, what
did I actually receive, and what is left after fixed and variable costs?** – per month, per guest and
per extra. Double-entry underneath, plain language on top. English, Sinhala, Tamil.

> The product is called **Homesty** and lives at `www.homesty.app`; guesthouses get `<name>.homesty.app`.
> The repository, the packages (`@homey/*`) and a few internal identifiers still carry the first working
> name; nothing a customer sees does. Name, Android package and site address are set in
> `apps/mobile/app.config.ts` and `apps/web/src/config.ts`.

## Layout

| Path | What |
|---|---|
| `docs/` | Design: architecture, data model, event → journal mapping, screens, acceptance tests, PDPA, distribution, cloud |
| `packages/core/` | The ledger: money, schema, events, reports, receipts, backup, sync, importer, iCal, licence, ESC/POS. Pure TypeScript, synchronous, no React |
| `apps/mobile/` | Expo / React Native Android app (also builds for the browser for testing and previews) |
| `apps/web/` | Next.js site for Vercel: one-page home with direct APK download and prices, checksums, update manifest, Stripe, licence, legal pages, the app in the browser for signed-in visitors |
| `supabase/` | Postgres schema (generated from the device schema), RLS, sync functions, edge functions |
| `.github/workflows/` | CI (tests, typecheck, UI flow, APK size) and signed releases |

## Run it

```bash
npm install

npm test                                   # ledger: every event mapping + the 10 acceptance tests
npm run typecheck

cd apps/mobile
npx expo start --web                       # the app in a browser (unencrypted preview database)
npx expo run:android                       # on a phone / emulator (needs Android Studio)
node scripts/check-i18n.mjs                # EN / SI / TA have the same keys and placeholders

npx expo export --platform web --output-dir dist
node e2e/serve.cjs dist 8787 & node e2e/booking-flow.cjs http://localhost:8787   # UI flow test
node e2e/screens.cjs http://localhost:8787 ../web/public/screens                  # website screenshots, 3 languages

cd ../web && npm run dev                   # website
```

Postgres sync test (optional): see `docs/07-cloud.md`.

## How the money logic is organised

* Every user action is one function in `packages/core/src/events/` that writes the business rows, one
  balanced journal entry and an audit-log row in a single transaction.
* Journal tables are append-only (database triggers refuse UPDATE and DELETE). Corrections are
  reversing entries, voids with a reason, or credit notes.
* Amounts are integers in minor units with a currency code; every foreign line stores its rate.
* Two bases everywhere: **earned** (by service date) and **received / paid** (by money movement).
* Taxes and service charge are configurable per property and **off by default**.

Start reading at `docs/02-event-journal-mapping.md`, then `packages/core/test/acceptance.test.ts`.

## Status

| Area | State |
|---|---|
| Ledger core, 12 event mappings, 9 acceptance tests | Done; `npm test` (SQLite) and `pg-sync.test.ts` (Postgres) pass locally and in CI |
| App: setup, bookings, calendar, folio, extras, checkout, receipts, costs, cash, stock, dashboard, accountant view, backup, PIN | Done; verified in a browser build by `e2e/booking-flow.cjs`. **Not yet run on a physical Android phone** |
| English, Sinhala, Tamil | All strings translated (machine-assisted). **Needs review by native speakers** |
| Cloud sync, staff roles, e-mail import, iCal | Server functions tested against Postgres; app screens written. **Not yet run against a live Supabase project** |
| Website, Stripe, licence tokens | Builds; routes tested with mocks. **Needs real Supabase / Stripe / Vercel projects and keys** |
| Thermal printer | ESC/POS encoding done and tested; the Bluetooth transport is still to do (needs a device) |
| Screenshot / WhatsApp share-to-app import | Not done (e-mail forwarding works) |
| Phase 3: channel manager, multi-property | Not started (channel manager needs a vendor decision) |
| Legal texts (privacy, terms, DPA), PDPA notes | Templates. **Need review by Sri Lankan counsel** |

## Releasing

Tag `vX.Y.Z` → `release.yml` builds signed per-ABI APKs with `SHA256SUMS`. One-time setup (signing
key, repository secrets, Android developer verification) is described in `docs/06-distribution.md`.
