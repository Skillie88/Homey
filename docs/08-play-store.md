# Google Play: from signing key to a live app

What has to happen, in order, and what to fill in. Files for the listing are in
`apps/mobile/store/play/` (icon, banner, screenshots per language).

## 0. One decision first: one key or two

The website APK is signed with your own key. On Google Play, Google signs the app.

* **A. One key (recommended, needs a computer with Java once).** You hand Google your own key as
  the app signing key. A phone can then move between the website version and the Play version
  without reinstalling. In the Play Console: Release → Setup → App signing → "Use a different key"
  → "Export and upload a key from Java keystore", and follow the steps there.
* **B. Google's key (no computer needed).** Leave Play App Signing as Google proposes it; your key
  is then only the *upload key*. The website version and the Play version count as two different
  apps for a phone: to move from one to the other the owner makes a backup (or has Cloud),
  removes the app, installs the other one and restores.

Choose before the first upload: it cannot be changed afterwards for this package name.

## 1. The signing key

Either on a computer with Java (`docs/06-distribution.md`, safest: the key never leaves you), or
with the workflow **Create signing key (once)** in GitHub Actions:

1. GitHub → Settings → Secrets and variables → Actions → New repository secret
   `ANDROID_KEYSTORE_PASSWORD` = a random password of 24 characters or more from a password manager.
2. Actions → "Create signing key (once)" → Run workflow → type `CREATE`.
3. Open the finished run, download `homesty-signing-key`, unzip it.
4. New repository secret `ANDROID_KEYSTORE_BASE64` = the whole text of `ANDROID_KEYSTORE_BASE64.txt`.
5. Keep `homesty-release.keystore` and the password offline, in two places.
6. Delete that workflow run (⋯ → Delete workflow run): the download is gone with it.

The repository is public: while the download exists, a signed-in GitHub user can fetch the locked
key file. It cannot be opened without the password. That is why the password is long and random
and the run is deleted straight away.

## 2. The first release

Push the tag `v<version>` (equal to `VERSION` in `apps/mobile/app.config.ts`). The workflow
"Release APK" builds and checks everything and publishes:

* `homesty-<version>-<cpu>.apk`: the website download (the button on the site switches on by itself);
* `homesty-<version>-play.aab`: the file for Google Play. It has no self-updater and no link to
  a payment page outside Google Play (Google's payments policy).

Download the `.aab` from the GitHub release.

## 3. Play Console: create the app

| Field | Value |
|---|---|
| App name | `Homesty Guesthouse Bookkeeping` |
| Default language | English (United Kingdom) |
| App or game | App |
| Free or paid | Free |
| Category | Business |
| Contact e-mail | `support@homesty.app` (must be a mailbox that is read) |
| Website | `https://www.homesty.app` |
| Privacy policy | `https://www.homesty.app/en/legal/privacy` |

## 4. Store listing

**Short description** (80 characters at most)

> Guesthouse and homestay bookkeeping. Works offline. English, Sinhala and Tamil.

**Full description**

> Homesty shows what your guesthouse really earns.
>
> Made for guesthouses, homestays, villas and small hotels with 1 to 15 rooms in Sri Lanka. You tap what happens: a booking, a breakfast, a payment, a bill from the shop. Homesty keeps the books behind it.
>
> WHAT YOU SEE
> • What you earned, what you actually received, and what is left after costs
> • Profit per guest, per room and per extra
> • Bills that are still open, and payouts you are waiting for
> • A forecast for the coming months, and tips to earn more
>
> MADE FOR THE FRONT DESK
> • Works without internet: everything is on your phone
> • English, Sinhala and Tamil, also on the receipt
> • Guests pay in rupees, dollars or euros, also mixed on one bill
> • Extras such as breakfast, laundry and transport on the bill in two taps
> • Receipt on paper or by WhatsApp
>
> BOOKING PLATFORMS
> • Booking.com, Airbnb and Agoda: commission and payouts are kept per booking
> • Their calendar links show their bookings in your calendar
> • Homesty is not a channel manager: it does not change prices or availability on the platforms
>
> YOUR RECORDS
> • Stored encrypted on your phone, with a PIN or fingerprint lock
> • Your own backup file, protected with a password
> • For your accountant: trial balance and journal as a spreadsheet, CSV or PDF report
> • Optional: sign in with a Homesty account to keep a backup online and use one guesthouse on several devices
>
> Homesty does not file taxes and gives no tax advice.
>
> Booking.com, Airbnb and Agoda are trademarks of their owners. Homesty is not affiliated with them.

Add Sinhala (si-LK) and Tamil (ta-IN) as extra languages once a native speaker has read the
translations; the screenshots for them are ready.

**Graphics** (in `apps/mobile/store/play/`)

| What | File |
|---|---|
| App icon, 512 × 512 | `icon-512.png` |
| Feature graphic, 1024 × 500 | `feature-graphic.png` |
| Phone screenshots, 1170 × 2280 | `screens/en/*.jpg` (also `si`, `ta`); use `today`, `extras`, `checkout`, `receipt`, `profit`, `dashboard`, `forecast` |

Made again with `node e2e/screens.cjs http://localhost:8787 store/play/screens play` (see the top of that file).

## 5. App content (the questionnaires)

* **App access**: "All functionality is available without special access". The app works without
  an account.
* **Ads**: no ads.
* **Content rating**: questionnaire for a utility / business app; no violence, no user-to-user
  communication, no location sharing.
* **Target audience**: 18 and over.
* **News app, health, government, financial features**: none. (It records the owner's own
  bookkeeping; it does not move money, give loans or advice.)
* **Data safety**:
  * Does the app collect or share user data? **Yes, collected; not shared.**
  * Encrypted in transit: **yes**. Users can ask for deletion: **yes**, at
    `https://www.homesty.app/en/legal/delete-account`.
  * Collected only when the owner signs in for the Cloud plan (optional), for *app functionality*
    and *account management*:
    * Personal info: e-mail address (the owner's account); name, e-mail address and phone number
      (guest details the owner types in).
    * Financial info: other financial info (the guesthouse's bookings, payments and costs).
    * Photos: only if the owner switches on passport photos.
  * Nothing is collected for advertising or analytics.
* **Account deletion** (asked for because accounts can be created): the address above.
* **Permissions**: camera (only when the owner takes a photo in the app, for example of a
  passport) and fingerprint. No location, contacts, microphone or storage access.

## 6. Upload and review

1. Testing → Internal testing → Create release → upload `homesty-<version>-play.aab`. Add your own
   Google account as tester and install it from the link Google gives. Check: set-up, a booking,
   checkout, receipt, backup.
2. A personal developer account created after November 2023 must first run a closed test with
   12 testers for 14 days before production opens. An organisation account does not.
3. Production → Create release → the same bundle → countries: Sri Lanka (add others later) →
   send for review. A first review usually takes a few days.
4. Later versions: raise `VERSION` and `VERSION_CODE`, push the tag, upload the new `.aab`.

## Not on Google Play

The Cloud plan is bought on the website. Google Play does not allow an app from its store to
link to a payment page outside it, so the Play build shows the plan and its status but no way to
buy. If the plan is ever to be sold inside the Play version, it has to be offered through
Google Play Billing as well.
