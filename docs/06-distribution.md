# Distribution: APK from our website, updates over the air, checksums, developer verification

## What CI produces

* `ci.yml` (every pull request): builds the release APKs for `arm64-v8a` and `armeabi-v7a`, fails if
  either is over **30 MB**, uploads them with `SHA256SUMS` as a test artifact (signed with the debug
  key – not for distribution).
  It also exports the app for Android and checks an update over the air end to end with a throw-away
  key (`apps/mobile/scripts/updates/updates.test.mjs`), and checks that every APK carries the runtime
  version a release would label its update with (see below).
* `release.yml` (tag `v*`, equal to `VERSION` in `apps/mobile/app.config.ts`): runs the ledger tests,
  builds the APKs **signed with your key**, publishes them with `SHA256SUMS` and the
  signing-certificate fingerprint as a GitHub release, and writes them into `apps/web/releases.json`
  on `main`. That last step switches on the download button (`GET /api/download`), the checksum list
  (`GET /api/checksums`), the in-app update (`GET /api/update`) and the update over the air
  (`GET /api/updates/manifest`, below).
  Secrets needed: `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`.
* The same run builds `homesty-<version>-play.aab` for Google Play (`EXPO_PUBLIC_STORE=play`): the same
  app and key, without the self-updater and without the permission to install packages, which Google
  Play does not allow. Upload that file in the Play Console; hand Google the same key as app signing
  key, so that a phone can move between the website APK and the Play version without reinstalling.
* "Run workflow" on `release.yml` is a rehearsal: the same build with a throw-away key, nothing
  published. It also makes, signs and serves the update over the air from a local build of the
  website and checks it as a phone would.

For a later version: raise `VERSION` and `VERSION_CODE` in `apps/mobile/app.config.ts`, describe the
change in `apps/mobile/release-notes.json` (three languages), then tag.

## Signing key (do this once, carefully)

```
keytool -genkeypair -keystore homesty-upload.keystore -alias homey -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Homesty"
base64 < homesty-upload.keystore | tr -d '\n'      # → secret ANDROID_KEYSTORE_BASE64
```

The password you type at the first command is the secret `ANDROID_KEYSTORE_PASSWORD`.

No computer with Java at hand: the workflow "Create signing key (once)" makes the key in GitHub
Actions; the steps and the trade-off are in [08-play-store.md](08-play-store.md), together with
everything for Google Play.

Keep the keystore and its passwords offline in two separate places. **If the key is lost, the app
can never be updated again** (Android refuses an update signed with another key) and the package
cannot be re-registered under developer verification.

## Updates over the air

The phone app from the website behaves like the app in the browser: with internet it gets the newest
version by itself, without internet it runs the last version it has, and the records keep working on
the phone and sync when the internet is back (that part did not change).

**What the product owner does: nothing new.** Raise `VERSION`/`VERSION_CODE`, write the release
note, publish the GitHub release (tag `vX.Y.Z`). The workflow decides per phone whether the release
arrives over the air or as an APK.

### Two kinds of release, one card

* **JavaScript only** (screens, texts, rules, the ledger: almost every release). The release workflow
  exports the app's JavaScript (`expo export --platform android`), signs it and puts it next to the
  APKs. A phone with the same native code downloads it in the background and runs it from the next
  start; the card on Today offers it at once: **Update now** restarts the app into it within a second,
  nothing to download or install at that moment.
* **Native code changed** (a new native module, an Expo SDK upgrade, a changed permission or config
  plugin). JavaScript for it would not run on the older APK, so phones do not get it over the air; the
  card offers the new APK as before (next section). After that APK, the following JavaScript-only
  releases come over the air again.

Which one it is follows from the **runtime version**: a fingerprint of everything native, computed by
expo-updates' fingerprint policy (`runtimeVersion: { policy: 'fingerprint' }` in `app.config.ts`).
Nobody bumps it: the build computes it, and the same value is in the APK (`assets/fingerprint`) and on
the update. `apps/mobile/fingerprint.config.js` leaves the app version and `extra` out of it (only
JavaScript reads them; without that every release would count as native). CI fails when an APK's value
differs from the one an update export computes; the release fails when an APK does not carry the
value of its own update. A phone only accepts an update with exactly its own value, and the website
only offers it to that value.

### How a phone gets it

1. At every start the app opens **at once** on the version it has (`fallbackToCacheTimeout: 0`) and,
   in the background, asks `https://www.homesty.app/api/updates/manifest` (`checkAutomatically:
   'ON_LOAD'`). While it stays open it asks again once a day and from **About → Check for a new version**.
2. The answer is the newest update for the phone's runtime version, or "no update". A newer one is
   downloaded in the background; each file is checked against its SHA-256 before it is kept.
3. When everything is there the card says "A new version is ready" with the release note. **Update
   now** restarts into it; otherwise it starts by itself at the next start. The app never restarts on
   its own while it is open: only the tap does that.
4. That start shows once "Updated to version X", as after an APK.

Download size: at most about 4.7 MB, mostly the JavaScript bundle (about 4.2 MB). Files are keyed by
their content (MD5, the same key the APK's own copies have), and expo-updates reuses a file it already
has under that key, so unchanged fonts and images are expected not to be downloaded again (to be seen
on a phone, below).

### Where the files live

* The update's files (`ota-<md5>.bundle`, `ota-<md5>.ttf`, …) are GitHub release assets of the tag,
  next to the APKs, and `update.json` describes the update.
* `publish-release.mjs` writes the release's `runtimeVersion` and `update` (`id`, `createdAt`, the exact
  signed `manifest` text and its `signature`) into `apps/web/releases.json`, and the certificate as
  `updateCertificate`. Only the newest update per runtime is kept (about 12 KB each), so the file
  stays small; nothing large is committed and Vercel only serves the manifest.
* `GET /api/updates/manifest` (Expo Updates protocol v1, as expo-updates 58 asks): headers
  `expo-protocol-version: 1`, `expo-platform: android`, `expo-runtime-version`, optional
  `expo-current-update-id`. Answers: **200** `multipart/mixed` with one `manifest` part and its
  `expo-signature` (the newest update for that runtime); **204** with `expo-protocol-version: 1` when the
  phone already runs it or nothing was published for its runtime; **400** for anything else. Never
  cached (`cache-control: private, no-store`). The route holds no key and serves the stored bytes as they are.
* `/api/update` also tells the app the runtime version of the latest release (`latestRuntimeVersion`),
  so a phone with the same native code does not get the APK card for it.

### Security model

* An APK is checked by Android (same signing key). JavaScript over the air is not, so the manifest is
  **code-signed** and the app refuses an update that is unsigned, signed with another key, or whose
  manifest or any file differs by one byte (`codeSigningCertificate` / `codeSigningMetadata` in
  `app.config.ts`). The workflow only publishes files on HTTPS addresses, each with its SHA-256 in
  the signed manifest (expo-updates skips the file check for a file without one, so there is none).
* The signing key is the **APK signing key** (the keystore in the repository secrets): no new secret.
  expo-updates needs a certificate with "code signing" usage, which the keystore certificate does not
  have, so the workflow makes a second, self-signed certificate **for the same key** on every build
  (`apps/mobile/scripts/updates/lib.mjs`, `certificateFromKey`): fixed serial number and dates
  (2000 to the end of 2049), so the same key always gives the same certificate and nothing has to be
  stored or committed. The private key is taken out of the keystore only in the runner's temporary
  folder (`key-from-keystore.sh`, checked to be the key of the APK certificate) and deleted at the end.
* The workflow refuses to publish an update signed with a key other than the published ones
  (`updateCertificate` in releases.json), just as it refuses an APK with another key.
* The Google Play build has updates over the air **switched off** (no address, no certificate): Google
  Play updates it, and it can never receive JavaScript made for the website build (the payment-link
  rule of the Play build stays in its own bundle). The release fails if the Play bundle would ask for
  updates, and an update is never made from a Play configuration.
* Without the certificate (a local build) the app has updates over the air switched off.
* When the certificate expires at the end of 2049, phones stop accepting updates over the air and keep
  running; an APK built then carries a new certificate.

### Never brick a phone, never lose data

* **Records are never touched by an update**: they are in the encrypted database on the phone, which
  expo-updates does not know about; an update only replaces the app's JavaScript.
* **A new version that crashes at start**: expo-updates (error recovery, on by default) marks it as
  failed and starts the previous version; the phone does not try that update again. A fixed release
  then comes over the air as usual.
* **Download cut off, phone switched off, mobile data gone**: files are written to a temporary name and
  only kept after their SHA-256 matches; an incomplete update is never started and the download is
  tried again at the next start.
* **Wrong or tampered manifest or file**: refused (signature, SHA-256, runtime version); the phone goes
  on with what it has.
* **Records from a newer version**: a new version may add columns. expo-updates only falls back to an
  older version for a crash *before* the first screen, and the app opens its database only after the
  first screen is on view (`load` in `apps/mobile/src/lib/app.tsx`), so it never falls back past a
  schema change. If a phone still ends up on an older version (for example a damaged update store),
  the screen "Your records were saved by a newer Homesty" has **Get the newest version**: it fetches
  the newest update and restarts into it, or says there is no internet, or offers the download page.
  The database is not changed meanwhile (`database_newer_than_app`). In the browser (records saved
  by a newer build in another tab) the button is **Refresh**: it reloads the page, which brings the
  newer build; the screen is in the language of the address (`?lang=`) or else of the browser.
* **Two starts in a row**: each start runs the newest complete version on the phone; a download that
  started earlier goes on or starts again.
* **Offline for months**: the app keeps running the version it has. Back online, it gets the newest
  update for its native code; if a later release needed a new APK, the card offers that APK as well.
* expo-updates keeps the running version and the newest one; older ones are removed.

### What only a phone can prove (check after the next two releases)

CI proves the build, the signature and the protocol; these steps prove the phone part. Use a phone
with the website APK of the first release that has this (0.1.4 or later) and some test records.

1. **First release with this (needs the APK).** Install it from the website as before, open it, add a
   test booking. Start the app in airplane mode: it opens at once and works.
2. **Second release (JavaScript only).** Before publishing, check that the release log says "Runtime
   version in every APK" with the same value as the first release. After the "Publish … on the website"
   commit is live:
   * Open the app on mobile data (Wi-Fi off). It opens at once. Within a minute or two (4–5 MB), the
     card on Today says "A new version is ready" with the new release note, "It is already downloaded".
   * Type something in a form, wait: the app does not restart by itself.
   * Tap **Update now**: the app is back within a second or two, shows "Updated to version X" once,
     and **More → About** shows the new version. The test booking is still there.
   * Close and reopen the app in airplane mode: it opens on the new version.
3. **Not taking a wrong update.** A test APK from CI (`homey-apk-unsigned-for-testing`) carries a
   throw-away certificate: installed on a spare phone, it never shows "A new version is ready" for a
   website update (the signature does not match).
4. **Rollback after a crash** can only be seen with a deliberately broken release; do not do that on a
   phone with real records. expo-updates' own tests cover it; the protection above (database opened
   after the first screen, **Get the newest version**) covers the records.

## Updates as an APK

How an owner hears about a new version that needs a new APK and installs it (website APK only; also
every release for phones from before over-the-air updates):

1. The app asks `/api/update?versionCode=N` by itself: when it starts, and again at most once a
   day while it is open (also when it comes back to the front after a day). Offline or on an error
   it shows nothing; the owner never sees a failed check.
2. A newer version puts a card at the top of **Today**: "A new version is ready", the release note
   in the owner's language, one line that nothing is lost ("Your bookings, money and settings stay.") and one button, **Update now**. A small **Later** hides the card until
   the next day; a `mandatory` release (or an install below `minSupportedVersionCode`) has no
   **Later**. When to show it is decided in `updateCard` in `packages/core/src/update.ts`; the
   "Later" day is kept per device in the `meta` table (`postponeUpdate`).
3. **Update now** downloads the APK for the phone's CPU type to the app cache ("Downloading…"),
   computes the file's SHA-256 and **refuses to continue if it differs from the manifest**, then
   hands the file to the Android package installer (`REQUEST_INSTALL_PACKAGES`); Android itself
   checks that the signature matches the installed app. A failure shows a plain message on the card
   and the button can be tapped again.
4. The first start after the update shows once "Updated to version X" with what is new: the
   release note the new build was tagged with (`apps/mobile/release-notes.json`, bundled in the
   app), so it needs no internet. It counts as seen the moment it is shown, and a fresh install
   never shows it.

More → About → **Check for a new version** uses the same check and install code and shows the
checksum; it is the place where "no internet" or a server error is shown, after a tap.

Phones that run 0.1.0 or 0.1.1 have no automatic check: they only find a new version through About
or the website. From the version with this card onwards, every later version is announced.

The Google Play build (`EXPO_PUBLIC_STORE=play`) asks nothing and shows no card: Google Play updates it.

On a phone that takes updates over the air, the APK card only appears when the latest release needs
other native code than the phone has (`latestRuntimeVersion` differs from the phone's runtime version,
`pickUpdate` in `packages/core/src/update.ts`); a version that came over the air uses the same card
with **Update now** restarting into it.

## The app in the browser (`/app`)

A tab that stays open keeps running the build it was opened with. The app notices a new deployment
by itself: at start, whenever the tab comes back to the front, and every three hours it fetches
`/app/index.html` (`cache: 'no-store'`) and compares the script files named there with the ones the
page loaded (their names carry a hash of their contents). When they differ, Today shows the same
card with one button, **Refresh**. The app never reloads by itself, since the owner may be typing.
Before reloading, what is still waiting to be written to IndexedDB is saved (`flushDatabase`).

`next.config.ts` sends `Cache-Control: no-cache` for `/app` and every address under it, so a reload
always asks for the newest page, and `immutable` for the hashed files under `/app/_expo/static/`.

## Android developer verification (your action required)

Facts as of 27 Nov 2026, from developer.android.com:

* Enforcement so far: Brazil, Indonesia, Singapore, Thailand, for installs from seven app stores,
  since 30 Sep 2026. **Direct website installs are not yet enforced anywhere.**
* Global rollout **starts January 2027** and widens "to all countries and all installation sources
  over several months"; 1 March 2027 is the readiness date given to other distributors. Sri Lanka
  has no country-specific date – plan for **1 March 2027**.
* After enforcement, an APK from an unregistered developer/package is blocked on certified devices
  unless the user goes through the "advanced" flow (developer options, 24-hour wait). In-app updates
  are checked the same way as first installs.

**You already have a Google Play developer account.** That account has been through Google's identity
check, so step 1 below is done: Play developers register packages they distribute outside Play from
the Play Console instead of opening a separate Android Developer Console account. Check the
"Android developer verification" page in your Play Console for the exact menu; the package
registration in steps 2–4 still has to be done once for this app.

It also means publishing on Google Play as a second channel is open to you (Play needs an `.aab`
bundle and uses Play App Signing; say so and the release workflow gets a bundle job). The website APK
and in-app updater stay as specified.

Steps (only you can do them – they need your account):

1. Create an account in the **Android Developer Console** (not Play Console) – *full distribution*,
   one-time USD 25.
   * Individual: government photo ID, proof of address, verified e-mail and phone.
   * Organisation: additionally a D-U-N-S number (free, can take up to 28 days – **start now**), a
     website verified in Google Search Console, organisation documents.
   * The free *limited distribution* account (50 devices, "no commercial intent") is not suitable.
2. Decide the final package name (`ANDROID_PACKAGE` in `apps/mobile/app.config.ts`, currently the
   placeholder `app.homesty`) **before** registering – it cannot be changed afterwards.
3. Register the package: enter the name, add the SHA-256 fingerprint of the upload key, and prove
   ownership by uploading an APK signed with that key that contains the console's snippet in its
   `assets/` folder. Put the snippet file in `apps/mobile/assets/` and tell me the file name; it is
   bundled automatically.
4. Wait for status "Registered", then publish.

Not confirmed: which documents Google accepts from Sri Lanka, payment methods there, and whether a
phone that is **offline** can install an update of a registered app (the installer API has a
`NETWORK_UNAVAILABLE` failure reason; the updater shows a "connect to the internet and try again"
message for it).

## Checksums for users

The site lists the full SHA-256 of each APK at `/api/checksums` (linked in the footer). To compare:

* Android: any "hash checker" app, or Files → file details on some phones
* Windows: `certutil -hashfile homey-0.1.0-arm64-v8a.apk SHA256`
* macOS / Linux: `shasum -a 256 homey-0.1.0-arm64-v8a.apk`

## Size and performance budget

* Per-ABI APK (no universal APK), Hermes bytecode, R8 minify + resource shrinking, two font families
  in two weights (≈ 640 KB), no icon font, no chart library.
* Native libraries are stored compressed in the APK (`useLegacyPackaging`). Measured in CI before
  that switch: arm64-v8a 36.0 MB (over the limit), armeabi-v7a 27.2 MB.
* Minimum Android 8.0 (API 26).
* The 30 MB limit is enforced by CI on every pull request.
* expo-updates adds its own native code (the updates database, a small patch library): expected
  under 1 MB per APK; CI measures it with the limit.
