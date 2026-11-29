# Distribution: APK from our website, updates, checksums, developer verification

## What CI produces

* `ci.yml` (every pull request): builds the release APKs for `arm64-v8a` and `armeabi-v7a`, fails if
  either is over **30 MB**, uploads them with `SHA256SUMS` as a test artifact (signed with the debug
  key – not for distribution).
* `release.yml` (tag `v*`, equal to `VERSION` in `apps/mobile/app.config.ts`): runs the ledger tests,
  builds the APKs **signed with your key**, publishes them with `SHA256SUMS` and the
  signing-certificate fingerprint as a GitHub release, and writes them into `apps/web/releases.json`
  on `main`. That last step switches on the download button (`GET /api/download`), the checksum list
  (`GET /api/checksums`) and the in-app update (`GET /api/update`).
  Secrets needed: `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD`.
* The same run builds `homesty-<version>-play.aab` for Google Play (`EXPO_PUBLIC_STORE=play`): the same
  app and key, without the self-updater and without the permission to install packages, which Google
  Play does not allow. Upload that file in the Play Console; hand Google the same key as app signing
  key, so that a phone can move between the website APK and the Play version without reinstalling.
* "Run workflow" on `release.yml` is a rehearsal: the same build with a throw-away key, nothing published.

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

## In-app update

How an owner hears about a new version and installs it (website APK only):

1. The app asks `/api/update?versionCode=N` by itself: when it starts, and again at most once a
   day while it is open (also when it comes back to the front after a day). Offline or on an error
   it shows nothing; the owner never sees a failed check.
2. A newer version puts a card at the top of **Today**: "A new version is ready", the release note
   in the owner's language, one line that nothing is lost ("Your bookings, money and settings stay.
   Only the app is renewed.") and one button, **Update now**. A small **Later** hides the card until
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
