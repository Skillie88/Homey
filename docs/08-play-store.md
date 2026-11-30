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
> • Calendar links: their bookings show in your calendar; with Cloud your booked nights are blocked on theirs too
> • Homesty does not change your prices on the platforms
>
> ALSO IN THE APP
> • Products with their own prices and stock: breakfast, water, soft drinks, beer
> • One bill for a visitor who is not staying, with a tip
> • Electricity and water counted in the profit per guest
> • With Cloud: your own website for the guesthouse, with photos and a WhatsApp button
>
> YOUR RECORDS
> • Stored encrypted on your phone, with a PIN or fingerprint lock
> • Your own backup file, protected with a password
> • For your accountant: trial balance and journal as a spreadsheet, CSV or PDF report
>
> FREE, WITH OPTIONAL CLOUD
> • The app is free, with everything for your books, for as long as you like
> • Cloud is optional, for a service fee: a backup every day, your devices in sync, your website and staff logins, run on our servers
>
> Homesty does not file taxes and gives no tax advice.
>
> Booking.com, Airbnb and Agoda are trademarks of their owners. Homesty is not affiliated with them.

### Sinhala (si-LK)

Play Console → Store listing → Manage translations → Add your own translation → Sinhala. The
screenshots are in `screens/si/`.

**App name**: `Homesty Guesthouse Bookkeeping` (unchanged)

**Short description**

> ගෙස්ට්හවුස් සහ හෝම්ස්ටේ ගිණුම් තැබීම. අන්තර්ජාලය නැතිව ක්‍රියා කරයි.

**Full description**

> Homesty ඔබේ ගෙස්ට්හවුස් එක ඇත්තටම උපයන දේ පෙන්වයි.
>
> ශ්‍රී ලංකාවේ කාමර 1 සිට 15 දක්වා ඇති ගෙස්ට්හවුස්, හෝම්ස්ටේ, විලා සහ කුඩා හෝටල් සඳහා සාදා ඇත. සිදුවන දේ ඔබ තට්ටු කරයි: වෙන්කිරීමක්, උදේ ආහාරයක්, ගෙවීමක්, කඩයේ බිලක්. ගිණුම් තැබීම Homesty විසින් කරයි.
>
> ඔබ දකින දේ
> • ඔබ ඉපැයූ මුදල, ඇත්තටම ලැබුණු මුදල සහ වියදම්වලින් පසු ඉතිරි වූ මුදල
> • අමුත්තෙකුට, කාමරයකට සහ අමතර දෙයකට ලාභය
> • තවම නොගෙවූ බිල් සහ ඔබ බලා සිටින ගෙවීම්
> • ඉදිරි මාස සඳහා පුරෝකථනයක් සහ වැඩිපුර ඉපයීමට උපදෙස්
>
> පිළිගැනීමේ මේසය සඳහා
> • අන්තර්ජාලය නැතිව ක්‍රියා කරයි: සියල්ල ඔබේ දුරකථනයේ ඇත
> • සිංහල, දෙමළ සහ ඉංග්‍රීසි, රිසිට්පතේද
> • අමුත්තන් රුපියල්, ඩොලර් හෝ යුරෝවලින් ගෙවයි, එකම බිලක මිශ්‍රවද
> • උදේ ආහාරය, රෙදි සේදීම සහ ප්‍රවාහනය වැනි අමතර දේ තට්ටු දෙකකින් බිලට
> • රිසිට්පත කඩදාසියෙන් හෝ WhatsApp මගින්
>
> වෙන්කිරීම් වේදිකා
> • Booking.com, Airbnb සහ Agoda: කොමිස් සහ ගෙවීම් එක් එක් වෙන්කිරීමට තබා ගනී
> • දින දර්ශන සබැඳි: ඔවුන්ගේ වෙන්කිරීම් ඔබේ දින දර්ශනයේ පෙන්වයි; Cloud සමඟ ඔබ වෙන්කළ රාත්‍රි ඔවුන්ගේ දින දර්ශනයේද අවහිර වේ
> • Homesty වේදිකාවල ඔබේ මිල ගණන් වෙනස් නොකරයි
>
> යෙදුමේ තවත්
> • තමන්ගේම මිල සහ තොග සහිත නිෂ්පාදන: උදේ ආහාරය, වතුර, සිසිල් බීම, බියර්
> • නවාතැන් නොගන්නා අමුත්තෙකුට එක් බිලක්, ටිප් සමඟ
> • අමුත්තෙකුගේ ලාභයේ විදුලිය සහ ජලය ගණන් ගනී
> • Cloud සමඟ: ඡායාරූප සහ WhatsApp බොත්තමක් සහිත, ගෙස්ට්හවුස් එකට ඔබේම වෙබ් අඩවියක්
>
> ඔබේ වාර්තා
> • ඔබේ දුරකථනයේ සංකේතනය කර ගබඩා කෙරේ, PIN හෝ ඇඟිලි සලකුණු අගුලක් සමඟ
> • මුරපදයකින් ආරක්ෂා කළ ඔබේම උපස්ථ ගොනුවක්
> • ඔබේ ගණකාධිකාරීට: ශේෂ පිරික්සුම සහ ජර්නලය පැතුරුම්පතක්, CSV හෝ PDF වාර්තාවක් ලෙස
>
> නොමිලේ, අවශ්‍ය නම් Cloud සමඟ
> • යෙදුම නොමිලේ, ඔබේ ගිණුම් සඳහා සියල්ල සමඟ, ඔබ කැමති තාක් කල්
> • Cloud අවශ්‍ය නම් පමණි, Cloud ගාස්තුවකට: සෑම දිනකම උපස්ථයක්, ඔබේ උපාංග සමමුහුර්තව, ඔබේ වෙබ් අඩවිය සහ සේවක පිවිසුම්, අපේ සේවාදායකවල
>
> Homesty බදු වාර්තා ගොනු නොකරයි, බදු උපදෙස්ද නොදෙයි.
>
> Booking.com, Airbnb සහ Agoda ඒවායේ හිමිකරුවන්ගේ වෙළඳ ලකුණු වේ. Homesty ඒවාට සම්බන්ධ නැත.

### Tamil (ta-IN)

Manage translations → Tamil. The screenshots are in `screens/ta/`.

**App name**: `Homesty Guesthouse Bookkeeping` (unchanged)

**Short description**

> விருந்தினர் விடுதி, ஹோம்ஸ்டே கணக்குப் பதிவு. இணையம் இல்லாமலும் இயங்கும்.

**Full description**

> உங்கள் விடுதி உண்மையில் ஈட்டுவதை Homesty காட்டுகிறது.
>
> இலங்கையில் 1 முதல் 15 அறைகள் கொண்ட விருந்தினர் விடுதிகள், ஹோம்ஸ்டேக்கள், வில்லாக்கள் மற்றும் சிறிய ஹோட்டல்களுக்காக உருவாக்கப்பட்டது. நடப்பதை நீங்கள் தட்டுகிறீர்கள்: ஒரு முன்பதிவு, ஒரு காலை உணவு, ஒரு கொடுப்பனவு, கடையின் ஒரு பில். கணக்குப் பதிவை Homesty பார்த்துக்கொள்ளும்.
>
> நீங்கள் பார்ப்பது
> • நீங்கள் ஈட்டியது, உண்மையில் கிடைத்தது, செலவுகளுக்குப் பின் மீதமிருப்பது
> • ஒரு விருந்தினருக்கு, ஒரு அறைக்கு, ஒரு கூடுதல் பொருளுக்கு லாபம்
> • இன்னும் செலுத்தப்படாத பில்கள், நீங்கள் காத்திருக்கும் கொடுப்பனவுகள்
> • வரும் மாதங்களுக்கான முன்கணிப்பு, மேலும் ஈட்ட உதவும் குறிப்புகள்
>
> வரவேற்பு மேசைக்காக
> • இணையம் இல்லாமலும் இயங்கும்: அனைத்தும் உங்கள் தொலைபேசியில் உள்ளது
> • தமிழ், சிங்களம், ஆங்கிலம்; ரசீதிலும்
> • விருந்தினர்கள் ரூபாய், டொலர் அல்லது யூரோவில் செலுத்தலாம்; ஒரே பில்லில் கலந்தும்
> • காலை உணவு, சலவை, போக்குவரத்து போன்ற கூடுதல்கள் இரண்டு தட்டல்களில் பில்லில்
> • ரசீது காகிதத்தில் அல்லது WhatsApp மூலம்
>
> முன்பதிவு தளங்கள்
> • Booking.com, Airbnb, Agoda: கமிஷனும் கொடுப்பனவுகளும் ஒவ்வொரு முன்பதிவுக்கும் தனியாக வைக்கப்படும்
> • நாட்காட்டி இணைப்புகள்: அவர்களின் முன்பதிவுகள் உங்கள் நாட்காட்டியில் தெரியும்; Cloud உடன் நீங்கள் முன்பதிவு செய்த இரவுகள் அவர்களிடமும் தடுக்கப்படும்
> • தளங்களில் உள்ள உங்கள் விலைகளை Homesty மாற்றாது
>
> செயலியில் மேலும்
> • தனித்தனி விலையும் இருப்பும் கொண்ட பொருட்கள்: காலை உணவு, தண்ணீர், குளிர்பானம், பீர்
> • தங்காத வெளியாருக்கு ஒரே பில், டிப்ஸுடன்
> • விருந்தினர் லாபத்தில் மின்சாரமும் தண்ணீரும் கணக்கிடப்படும்
> • Cloud உடன்: புகைப்படங்களும் WhatsApp பொத்தானும் கொண்ட, உங்கள் விடுதிக்கான சொந்த இணையதளம்
>
> உங்கள் பதிவுகள்
> • உங்கள் தொலைபேசியில் குறியாக்கம் செய்து சேமிக்கப்படும்; PIN அல்லது கைரேகைப் பூட்டுடன்
> • கடவுச்சொல்லால் பாதுகாக்கப்பட்ட உங்கள் சொந்த காப்புப் பிரதிக் கோப்பு
> • உங்கள் கணக்காளருக்கு: இருப்பாய்வும் நாளேடும் விரிதாள், CSV அல்லது PDF அறிக்கையாக
>
> இலவசம், விரும்பினால் Cloud
> • செயலி இலவசம், உங்கள் கணக்குகளுக்கு எல்லாமும், நீங்கள் விரும்பும் வரை
> • Cloud விரும்பினால் மட்டும், Cloud கட்டணத்துடன்: தினமும் ஒரு காப்பு, உங்கள் சாதனங்கள் ஒத்திசைவில், உங்கள் இணையதளம், ஊழியர் உள்நுழைவு, எங்கள் சேவையகங்களில்
>
> Homesty வரி அறிக்கைகளைத் தாக்கல் செய்யாது; வரி ஆலோசனையும் வழங்காது.
>
> Booking.com, Airbnb, Agoda ஆகியவை அவற்றின் உரிமையாளர்களின் வர்த்தக முத்திரைகள். Homesty அவற்றுடன் இணைந்ததல்ல.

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
  * Collected only when the owner signs in for Cloud (optional), for *app functionality*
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

The Cloud service fee is paid on the website. Google Play does not allow an app from its store to
link to a payment page outside it, so the Play build explains Cloud and shows its status, but no
price and no way to pay. If Cloud is ever to be sold inside the Play version, it has to be offered through
Google Play Billing as well.
