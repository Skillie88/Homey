# @homey/web

The Homesty website: marketing pages, APK download with SHA-256 checksums, the in-app update manifest,
Stripe subscriptions, offline-verifiable licence tokens, legal pages, the account page (export and
delete Cloud data) and the app itself in the browser for signed-in visitors. Next.js App Router, no UI framework, one stylesheet.

## Run locally

```bash
npm install                    # from the repository root (npm workspaces)
npm run dev -w @homey/web      # http://localhost:3000
npm run build -w @homey/web && npm run start -w @homey/web
npm run check:i18n -w @homey/web
```

Nothing in `.env.example` is needed to build or to browse the public pages. A route whose settings are
missing answers `503 {"error":"not_configured"}` instead of failing the build.

## Deploy on Vercel

1. New project → import the repository → **Root Directory `apps/web`** (leave "Include files outside
   the root directory" on: the site imports `packages/core`).
2. Framework preset Next.js. Build and install commands: defaults.
3. Region: `vercel.json` pins functions to `bom1` (Mumbai), the closest region to Sri Lanka and the same
   region as the Supabase project (`ap-south-1`). Keep functions and
   database in the same region.
4. Environment variables: everything in `.env.example`. `SUPABASE_SECRET_KEY`,
   `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `LICENCE_SIGNING_KEY` are secrets: set them for
   Production (and Preview only with test-mode values), never with a `NEXT_PUBLIC_` prefix.
5. Stripe: create one product "Homesty Cloud" with a monthly and a yearly recurring price and put the two
   price ids in `STRIPE_PRICE_MONTHLY` / `STRIPE_PRICE_YEARLY`. Add a webhook endpoint
   `https://<your-domain>/api/stripe/webhook` for the events `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`,
   `invoice.payment_failed`; copy its signing secret to `STRIPE_WEBHOOK_SECRET`. Enable the Customer
   Portal in Stripe (Settings → Billing → Customer portal).
6. Supabase: Auth → URL configuration → Site URL = `https://<your-domain>` and add
   `https://<your-domain>/**` to the redirect allow-list (two stars: the sign-in link returns to
   `/<lang>/dashboard`, and one star does not match a path with a slash in it). Only if other
   applications should sign people in with their Homesty account: Auth → OAuth Server → Authorization
   path = `/oauth/consent` (the consent screen is `src/app/[lang]/(site)/oauth/consent`).
7. Licence key: generate once (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`),
   store as `LICENCE_SIGNING_KEY`, then read the public key from `/api/licence/public-key` and compile it
   into the app. Back the private key up offline: changing it invalidates every token in the field.

## Routes

| Route | What |
|---|---|
| `/{en,si,ta}` … | Pages. `/login` etc. without a language redirect to the visitor's language (cookie, then `Accept-Language`, then English). |
| `/oauth/consent?authorization_id=…` | Consent screen of the Supabase OAuth 2.1 server: sign in if needed, show the asking application, allow or deny. |
| `/app` | The app itself, built for the browser (`npm run build:app`, committed in `public/app`; run it again whenever the app or the ledger changes — CI fails when it is out of date). Two ways in: `/app?example=1&lang=si` is the demo with the example guesthouse (`/{en,si,ta}/demo` and the old `/demo-app` redirect there); `/app?account=1` is the signed-in visitor's own guesthouse, the same one as on the phone (`/{en,si,ta}/dashboard` forwards there after sign-in). The Supabase address, publishable key and licence public key are compiled in by `scripts/build-webapp.mjs`. |
| `/{lang}/{country}`, `/{lang}/{country}/{topic}` | Pages for search and answer engines: one home page per country in each of that country's languages (`/en/sri-lanka`, `/si/sri-lanka`, `/ta/sri-lanka`) and one page per topic (`guesthouse-bookkeeping`, `booking-com-airbnb-commission`, `profit-per-guest`, `offline-accounting-app`). Countries live in `src/markets/` (one file each), texts in `src/seo/` (one file per language, written for any country). Each page carries its facts, questions and breadcrumb as structured data and names its other languages (`en-LK`, `si-LK`, `ta-LK`). `/llms.txt` gives the same facts to language models. |
| `/brand/…`, `/favicon.ico`, `/manifest.webmanifest`, `/robots.txt`, `/sitemap.xml` | Logo files (`homesty-logo.svg/.png`, `homesty-icon-*.png`, `homesty-share.png` for link previews), and what search engines read. The home page carries the organisation, site name and logo as structured data. |
| `/{en,si,ta}/stay/<name>` | A guesthouse's own website ("My website" in the app), in one of three designs (`coast`, `garden`, `evening`). A published Cloud guesthouse is read with the secret key through `site_page` (migration `0008_sites.sql`): what the owner typed, the photos (bucket `site-photos`, allowed in the CSP's `img-src`) and the rooms; unknown, offline or plan not active: 404. The made-up example `palm-rest` is always there (no-index; `?design=garden` shows it in another design). Published sites are in `/sitemap.xml`. With `SITES_DOMAIN=homesty.app` set and a wildcard domain on Vercel, `<name>.homesty.app` shows the same page. |
| `GET /api/ical?url=…` | Fetches a booking platform's calendar link for the app in the browser, which may not fetch it itself. Only https links on booking.com, airbnb and agoda domains (and this site's own), only calendars, at most 2 MB. |
| `GET /api/rates?since=YYYY-MM-DD` | `{rates:[{date,currency,rateE6}]}`: LKR per USD and EUR for every day since. Public. `GET /api/cron/rates` (Vercel Cron, daily) stores today and fills holes of the last 120 days. Needs migration `0006_rates.sql`. |
| `GET /download/homesty.apk[?abi=…]` | The newest published APK itself, passed through from the GitHub release (with `Range`), so the download starts on the page. This is what the download button uses. Without `abi`: the file for all phones. |
| `GET /ical/<token>.ics` | A room's calendar link (iCal export) for Booking.com, Airbnb and Agoda: the taken nights of that room as all-day `Not available` events, dates only. Token from `ensure_calendar_link` (migration `0007_calendar_links.sql`), looked up with the secret key. Unknown token or no Supabase: 404. `Cache-Control: public, max-age=300`. See `docs/07-cloud.md`. |
| `GET /api/download[?abi=…]` | The same choice as a redirect to the file on GitHub. |
| `GET /api/checksums` | SHA-256 of each file of the newest release, plain text. |
| `GET /api/update?versionCode=N` | `{latestVersionCode, latestVersion, mandatory, notes:{en,si,ta}, apks:[{abi,url,sha256,size}]}`. CDN-cached. |
| `GET /api/licence?property=<uuid>` | Bearer = Supabase access token of a member. `{token, payload}`; token verified offline by `verifyLicence` in `packages/core/src/licence.ts`. |
| `GET /api/licence/public-key` | `{algorithm:"ed25519", publicKeyHex}` |
| `POST /api/stripe/checkout` | `{propertyId, interval:"monthly"\|"yearly", lang?}`, Bearer token, owner only → `{url}` |
| `POST /api/stripe/portal` | `{propertyId, lang?}`, Bearer token, owner only → `{url}` |
| `POST /api/stripe/webhook` | Stripe → `subscriptions` table (service role). Signature checked on the raw body. |

The account page calls Supabase directly with the visitor's session (row level
security applies): tables `property_members`, `property`, `subscriptions`, `accounts`, `journal_lines`,
`folio_lines`, `voids`, `rooms`, and the functions `export_my_data(p_property_id)` and
`delete_my_data(p_property_id)`.

## Publishing a release (`releases.json`)

`releases.json` drives the download button (`/api/download`), `/api/checksums` and `/api/update`. CI appends an entry after building and
signing the APKs (format documented in `src/lib/releases.ts`):

```json
{
  "versionCode": 2,
  "version": "0.2.0",
  "date": "2027-01-15",
  "mandatory": false,
  "minSupportedVersionCode": 1,
  "notes": { "en": "…", "si": "…", "ta": "…" },
  "apks": [
    { "abi": "arm64-v8a", "url": "https://github.com/<owner>/<repo>/releases/download/v0.2.0/homesty-0.2.0-arm64-v8a.apk", "sha256": "<64 hex>", "size": 21345678 },
    { "abi": "armeabi-v7a", "url": "https://…/homesty-0.2.0-armeabi-v7a.apk", "sha256": "<64 hex>", "size": 19876543 }
  ]
}
```

* `sha256` is of the exact file behind `url` (`sha256sum file.apk`). The app refuses an update whose
  download does not match.
* Set `signingCertSha256` at the top of the file to the release certificate fingerprint
  (`keytool -list -v -keystore release.jks` → SHA256), once.
* Remove the entry marked `"placeholder": true` when the first real release is added. Placeholder
  entries are never offered: the download buttons read "Coming soon" until a real release is listed.
* The site only links to the APKs (GitHub Releases or Vercel Blob); it does not host them.

## Security notes

* Content-Security-Policy with a per-request nonce (`src/proxy.ts`): no `unsafe-inline` for scripts or
  styles, `frame-ancestors 'none'`. This makes pages render per request. Do not add `style={{…}}`
  attributes: they are blocked by the policy; use a class in `globals.css`.
* Other headers (HSTS, nosniff, referrer policy, permissions policy) are in `next.config.ts`.
* State-changing routes take a bearer token, not a cookie, validate every input, and return stable
  error codes without upstream details.
* The webhook re-reads the subscription from Stripe on every event and upserts by property, so
  replays and out-of-order deliveries are harmless.
* Rate limiting is not implemented in code. Before launch, add a Vercel Firewall rate-limit rule for
  `/api/licence` and `/api/stripe/*` (for example 20 requests per minute per IP).
* Legal pages are templates and are marked as such on the page. They need review by Sri Lankan counsel.
