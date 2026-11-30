# Screen list

Bottom tabs: **Today · Calendar · Money · Dashboard · More**. A language button (EN / සිං / த) sits in
every header: one tap cycles the language, no restart, no navigation reset. Buttons are ≥ 48 dp, labels
wrap (no fixed widths), so 40 % longer text fits.

Phase: **1** = MVP, **2**, **3**. Role: O = owner, M = manager, S = staff.

**Texts that tell the owner something** (banners, cards with a message, pop-ups, hints, empty states,
errors) are one short sentence: what the owner must know or do, at most 14 words in English, aim for
10. A pop-up that asks for a decision is the question, plus the consequence only when it cannot be
undone or costs money. **Explanations** behind an “i” or at the top of a screen are at most two short
sentences, about 20 words. Plain words in the present tense; no reasons, examples, reassurance or
“please”. Never drop a fact that prevents harm (cannot be undone, data gone without a backup, money or
stock moves, a closed month, “nothing was changed”). Sinhala and Tamil say the same short message in
their own words.

## First run

| # | Screen | Phase | Notes |
|---|---|---|---|
| F1 | Language (no screen) | 1 | No question: the app starts in the language of the phone (`Intl` locale) or the browser (the website's `?lang=` first, then `navigator.languages`) when that is English, Sinhala or Tamil, else English. The language button in the header of every set-up step changes it with one tap. |
| F2 | Data-responsibility notice | 1 | Free plan: data lives only on this phone, we cannot recover it, you are responsible for device, backups and guest data. Must tick + accept. |
| F3 | Setup wizard (5 to 7 steps, < 3 min; “Step n of m” counts only the steps that apply) | 1 | 1 Property name, currency you mostly price in · 2 Rooms (names, rate + currency) · *Today's exchange rates*, only without internet and when a price is in USD or EUR · 3 Booking platforms in use (Booking.com, Airbnb, Agoda) with their commission · 4 Products you sell (pre-ticked, editable prices; food and drinks get **How many now?**, optional, empty = no stock kept) + monthly fixed costs · 5 “Do you charge tax to your guests?” **No** (default) / **Yes**: one percentage and “Is the tax already in your prices?”, stored as one tax on rooms and extras (`addTax`); no advice, no preset rate · 6 only when a platform is ticked: “Connect your rooms with the calendar of your booking platforms”, one button per platform (“Connect Booking.com calendar”) that finishes the set-up and opens Platform calendars on that platform, or “Later”. No opening cash (entered later on M4). No website question: the website is part of the Cloud plan (S11c). Every optional step is passed with one tap. |
| F4 | Create PIN / enable fingerprint | 1 | Skippable, reminded later |
| F5 | Restore from backup | 1 | Alternative to F3: pick file, enter passphrase |

## Daily work

| # | Screen | Phase | Role | Notes |
|---|---|---|---|---|
| T1 | **Today** | 1 | O M S | **A new version is ready** card on top when the website has a newer version (release note, “Your bookings, money and settings stay.”, **Update now**: for a version that came over the air it restarts the app into it (“Already downloaded. The app restarts in a second.”, “Restarting…”), for a release that needs a new APK it downloads and installs it (“Downloading…”, the failure in plain words); small **Later** = hidden until the next day, absent for a mandatory release); in the browser the same card with **Refresh** after a new deployment; not in the Google Play build. Once after an update: **Updated to version X** with what is new, **OK**. **Finish setting up** card while something chosen in the set-up is not done yet (one button per item: connect that platform's calendar, until a calendar of it is linked; make the website (only from older set-ups, which still asked about it), until it is published; **Hide this**). Arrivals, in-house, departures with the day's walk-in sales in the same list (**Leaving today and walk-in sales**: time, what was sold in short, amount, "Tip …"; tap opens the sale), unpaid balances, "needs attention" (arrivals not checked in, draft fixed costs, backup overdue, low stock, platform bookings no longer in their platform's calendar) |
| C1 | **Calendar** (rooms × days grid) | 1 | O M | Tap empty cell → new booking; tap booking → folio. Double-booking shown in red. iCal blocks hatched (phase 2). |
| B1 | Booking form | 1 | O M | Guest (search / new, repeat-guest badge), dates, room, rate (each night priced by its own date: a season of the room, of all rooms, else the room's price; when the nights differ the field stays empty and shows how the total is made up, “2 × LKR 9,000 + 2 × LKR 15,000”, with “A price typed here is used for every night.”; a typed price is one price for every night, emptying the field goes back to the calendar), guests, channel, ref, commission % or amount, payment model, expected payout date, deposit. A deposit in USD or EUR shows the rate field of the checkout (today's rate, “Enter today's exchange rate for EUR first.” when none is known, the old-rate warning); the bill's deposit and refund panel does the same. "Same as last booking" prefill. Stay total with service charge and tax as check-in posts it. |
| B2 | **Folio** | 1 | O M S | Running bill: nights (each at its own price, “2 × LKR 9,000 + 2 × LKR 15,000”, followed by “+ service charge and tax” / “+ tax” / “+ service charge” when those are added on top, so the line adds up to the total next to it, as on the booking form; changing the stay keeps the price of the nights it keeps and prices added nights by their own date, unless a price is typed), extras, discounts, deposits, payments, balance per currency. Actions: check in (a stay whose first night is not today or last night asks “This stay is from … to …. Check in anyway?” first), add extra, add ride, discount, take deposit, checkout, change dates, cancel / no-show. Checked in or out (O M): one row **Electricity and water used** (“optional”, or what was entered: “120 kWh · 3 units”) opens two number fields **Electricity (kWh)** and **Water (units)** (m³ behind “i”), **Save**; empty = not entered. Any time, also after checkout, not for a stay that starts in a closed month. Only for the profit per guest: the bill and the books do not change. |
| B3 | Add extra (icon grid) | 1 | O M S | Tap item = +1 and done (2 taps from the folio). A group (“Soft drinks ›”) is one tile; tapping it shows its products and **All products** goes back (a grouped product is 3 taps). Long-press for quantity / price override. The walk-in sale screen shows the same tiles. |
| B3a | **Sell to a walk-in** (`/sale`) | 1 | O M S | A basket: tap a product = +1 (count on the tile, **−** on the tile and in the basket list takes one back), groups open as on B3. Total and **Take payment** always in view at the bottom. Payment step: total (and in USD/EUR), **Received** prefilled with the total, tenders as on B5, rate per foreign currency used; more than the total shows **Tip: LKR …** with the line “Gave change back? Then type only what you kept.” always in view, before **Confirm sale**; less cannot be confirmed. Nothing is booked before Confirm sale; leaving with a filled basket asks once. After the sale: "Sold for …" with **Open**. |
| B3b | Walk-in sale (`/sale/[id]`) | 1 | O M (view: S) | What was sold, total, how it was paid, tip; **Receipt** (issued once, every line, total, payment and tip); **Change this sale** (− / + per product; **+ Add a product** opens the same tiles as B3a, groups included, hidden products left out, and a tap puts one on the sale at today's price while products already on it keep the price they were sold at; payment prefilled and following the products until the owner types one, so the tip stays; the tip card with the change line as on B3a; **Save the change**) and **Cancel this sale**: booked as a reversal plus the corrected sale, never edited (see mapping 3a). Not in a closed month. A changed or cancelled sale says so. |
| B4 | Add ride / tour | 1 | O M S | Fare, commission, mode A (guest pays driver) / mode B (we collect), driver name |
| B5 | **Checkout** | 1 | O M | Total due in LKR and in USD/EUR at today's rate (editable), tenders (currency × cash/card/bank), discount (at most the bill: more says “The discount is more than the bill.” and Confirm stays off), tip for staff, remaining balance live; a figure below zero is shown as “Credit for guest LKR …”, never as settled; paid above what is due shows **Tip: LKR …** (income, booked as tip) instead of change or credit, with the change line of B3a always in view. Draft survives language switch and app kill. |
| B6 | Receipt preview / share | 1 | O M | Language per guest; share PDF or image (WhatsApp, email…); thermal print (phase 2); **Correct with a credit note** on the stay's newest receipt: “Which lines were wrong?” with a tick box per line (nothing ticked) and “The whole receipt was wrong”, the reason, then “Comes off the bill: …” and “The guest then has … credit to give back or keep.” / “still owes …” / “Nothing is left to pay or to give back.”, **Make the credit note**. The credit note then shows “The guest has … credit.” with **Give money back** (opens the bill's refund with the amount) and **Keep it as credit**. The bill marks credited lines “On credit note A-…” and, for a stay that has left, shows “Receipt … is corrected. Add what was right, then make a new receipt.” with add extra, change stay, **Put the night of … back** per credited night (its price asked, prefilled with the night's own price) and make receipt (a walk-in sale's receipt is corrected from the sale itself) |
| G1 | Guests list / detail | 1 | O M | History, total spent, notes; passport section behind consent (sensitive) |

## Money

| # | Screen | Phase | Role | Notes |
|---|---|---|---|---|
| M1 | **Money** home | 1 | O M | Drawer balance per currency, bank, card clearing; unpaid bills; platform payouts expected |
| M2 | Expense quick entry | 1 | O M | Category grid, amount, currency, paid now / later, supplier, photo. A dollar or euro cost shows the rate of its own date and follows a changed date, until the owner types a rate. |
| M3 | Expenses list (drafts · unpaid · all) | 1 | O M | Confirm monthly drafts, pay bill, void with reason. A dollar or euro bill is paid from its own drawer, or in rupees (**Cash LKR** or **Bank**) at today's rate, shown and editable, with “Paid in rupees: LKR …” |
| M4 | Cash actions | 1 | O | **Cash you started with** (only until it is given; per currency and **Money in the bank**, dated on the first day in the books; empty or 0 is “none” and is saved too; a dollar or euro amount shows the rate field of that day), bank deposit / transfer, owner took money, owner put money in, cash count (says to enter the starting cash first while there is none), card settlement, pay out tips / service charge, pay driver |
| M4a | A drawer never goes below zero unasked | 1 | O M S | Every payment, withdrawal or move out of a cash drawer that holds less asks once: “The EUR cash drawer has only EUR 0. Go ahead anyway?” (costs, monthly costs, pay bill, buy stock, refund and “Give money back” after a credit note or a cancellation, owner took money, move money, tips, service charge, driver, taxes), and so does undoing money already received: cancelling a walk-in sale, changing it to less (the difference handed back), taking a payment off a bill, and taking off a ride whose commission came in cash (`moneyOutOnUndo` says what goes back out of each drawer). Bank and card are not asked about; platform commission is paid from the bank. |
| M5 | Platform payouts | 1 | O | Per channel: open bookings, record payout (amount, date, fee), pay commission invoice |
| M6 | Exchange rates | 1 | O M | Fetched automatically for every day (website `/api/rates`, one history for everybody); the owner can still type today's rate, which then wins for that day. History with typed days marked. |
| I1 | Inventory list / item | 2 | O M | Stock level as **now / at last refill** ("17 / 24 pcs"; one number before the first refill), low-stock flag, purchase, count, **Sold as: …** the product that takes from it (tap to open it) |

## Owner

| # | Screen | Phase | Role | Notes |
|---|---|---|---|---|
| D1 | **Dashboard** | 1 | O | One screen, little scrolling: a period (this month · last month · 3 months · this year · own dates), three figures (earned · received · what is left), and **profit per guest · extra · room · month** for that period (top five, tap a row for earned and costs, "show all"). Buttons to the month in detail, the forecast and the accountant view. Explanations open behind an "i". |
| D2 | Month in detail (`/month`) | 1 | O | Month selector + compare. Earned with **Tips** on their own line when there are any · money still to come · costs fixed vs variable · rooms filled, average rate, RevPAR · extras revenue & margin · platforms after commission · break-even nights · cash per currency. Link to profit per stay (`/profit`): revenue − commission − cost of extras − **Electricity and water** (its part, see mapping) = contribution; − share of the other fixed costs per night = profit. |
| D3 | Extras detail | 1 | O | Quantity, revenue, cost, margin per extra type |
| D4 | Forecast and tips (`/forecast`) | 2 | O | This month and the next three: likely result, and the result if no more bookings come. Nights booked + nights the place usually fills (same month last year once the books go back that far); extras per night from history, a returning guest's own spending. Tips with their figures: extras to sell more, extras with a thin margin, commission vs direct, the quiet day of the week, free rooms in the next two weeks. Nothing is predicted before two weeks of history. |
| A1 | Accountant view | 1 (journal, trial balance) / 2 (GL, P&L, balance sheet, exports) | O | Read-only; CSV/XLSX and monthly PDF in phase 2. One rule with the dashboard (`reportPeriod`): the running month counts through today, so the nights a checked-in guest has not slept yet (posted at check-in, each dated its own night) count from their own day on; a past month counts whole. Every tab and every file (journal CSV, trial balance CSV, Excel, monthly report) shows the same days (`accountantFigures`). |

## More / settings

| # | Screen | Phase | Notes |
|---|---|---|---|
| S1 | Property, rooms, seasonal rates | 1 | **Close past months**: nothing can be changed up to and including that date; a date after today is refused (“The closing date cannot be after today.”). |
| S2 | Products and prices (`/settings/extras`, one product `/settings/product`) | 1 | List of every product and group (products indented under their group, stock left shown as now / at last refill), **Add a product** (no limit) and **Add a group**, hidden ones under **Hidden** with **Show again**. A product opens to change name, price, estimated cost, picture, group, revenue category, **Keep stock of this** (on by default for food, drinks and unknown products, off for services and rides; when on: **How many do you have now?**, or **Takes from stock: …** an existing stock item), **Hide this product**. A group: name, picture, its products, **Add a product to this group**, **Hide this group**. |
| S3 | Channels | 1 | Default commission, payment model, payout delay; iCal URL (2) |
| S4 | Fixed monthly costs | 1 | Recurring drafts. Changing a cost (amount, category, name, day) changes its draft still waiting under **To confirm**; stopping it takes that draft away. Confirmed costs stay. A draft dated in a closed month is confirmed on the first open day (the day after the closing date) (“This month is closed, so it is booked on ….”) or discarded. |
| S4a | **Electricity and water** (`/settings/utilities`, next to fixed costs) | 1 | Optional contract per utility: **Fixed price per month** and **Price per kWh** for electricity, **Fixed price per month** and **Price per unit** for water (m³ behind “i”). One **Save**. Empty = no contract: each month's bills are spread over that month's guests by nights. The rule behind “i” (see mapping, “Electricity and water in the profit per guest”). Owner only. |
| S5 | Taxes and service charge | 1 | All off by default. Switch **I charge tax to my guests**: one field **Tax percentage** (18 for a new tax: the IRD standard VAT rate, “usual rate in Sri Lanka, change it if yours differs”) and one choice **Tax comes on top of my prices** / **My prices already include the tax**, **Save**. Only then a second switch **I take the tax on my purchases off** (explanation behind “i”): costs get the field **Tax in this amount** (prefilled from amount and percentage, may be 0; also on monthly drafts and to correct a recorded cost). Service charge as before. Several taxes, “charged on”, tax on service charge: under **More options** (opens by itself when more than one tax exists). Month screen and dashboard: block **Tax** (charged, on purchases, to pay / to get back) for the screen's period. |
| S6 | Chart of accounts | 1 | Rename, fixed/variable switch, add account |
| S7 | Backup and restore | 1 | Export encrypted file → share; 7-day reminder; restore |
| S8 | Security | 1 | PIN, fingerprint, auto-lock. In the browser no PIN is offered (one kept in the browser protects nothing): “The browser has no PIN; the app on your phone can be locked with one.”, and a PIN set there by an earlier version is ignored. |
| S9 | Audit log | 1 | Who, when, what |
| S10 | About, updates, checksums | 1 | Version, update check (over the air first, then whether a new APK is needed; a version that came over the air: “Version X is ready.” with **Update now**; in the browser after a new deployment “A new version is ready” with **Refresh**), SHA-256 of an APK update. The same answer as the card on Today (`offerOf`): never “You have the newest version.” while that card offers one. |
| S11 | Cloud plan (`/cloud`) | 2 | Sign in by e-mail code, subscribe (Stripe, on the website), sync status, staff and roles, inbound e-mail address, import drafts, delete my cloud data |
| S11b | Platform calendars (`/ical`) | 2 | Per room and platform: 1. their iCal link into the app (read at once after pasting, with one line “Stays found · new”, then every hour); 2. the room's own calendar link for the platform (Cloud with sync on). Each unknown stay: **Add as booking** (that room, dates and platform, the room's rate, guest “Booking.com guest”; editable afterwards; never a second booking for the same nights), always after the question “Add this as a booking?” with the nights and the amount (`blockOffer`: priced like a new booking, each night at its own price with service charge and tax as the booking form's total, so the amount is what is booked), or Add details; several: **Add all N**, after one question with the nights and the amount of all, and only for reservations of at most 28 nights. What the platform says the nights are (`blockKind`): a reservation (Airbnb “Reserved”), closed (Airbnb “Not available”: listed apart under **Closed on the platforms**) or not said (Booking.com writes “CLOSED - Not available” for both): the last two and longer stays carry one line saying so and are never in Add all. All of them block the room. A platform booking that its platform's calendar no longer shows: one card with **Cancel it here** (after a question) and **Keep it**; Today shows “Bookings no longer in their platform's calendar: N” until each is decided. Opens on a platform with `?channel=booking_com&room=…`. |
| S11c | My website (`/website`, More) | 2 | Part of the Cloud plan. Owner or manager with a signed-in account and an active plan. Without them the screen only explains: what the website is, the three designs as pictures, “Your own website is part of Cloud.” and one step at a time: not signed in, the e-mail code sign-in on this screen (one field, then the code; the guesthouse is then linked to the account without asking, `claimProperty`); signed in without a plan, one button **Get Cloud** (the website's `/<lang>/account`; in the Google Play build a sentence instead, no button); a page that was online while the plan ended: “Your website is offline until Cloud is active again.” with the same button. The screen looks again when the app comes back to the front. Another account's guesthouse, no connection or a build without a server: one sentence; the demo: the no-plan view with **Get Cloud** to the pricing page. With the plan: three design cards with a picture, fields prefilled with the guesthouse name (place, one line, a few lines, WhatsApp, phone, e-mail, optional Google Maps link, never cut off: what Google adds when sharing (`?entry=…&g_ep=…`) is dropped, if needed also the `/data=…` part of a place link, and a link that still does not fit the server's 400 characters is refused with “This map link is too long. In Google Maps, tap Share and copy that link.”; WhatsApp and phone typed in any usual way, “077 123 4567”, “77 123 4567”, “+94 …”, “0094 …”, and shown right below as guests will reach them, “Guests will WhatsApp +94 77 123 4567.”; what cannot be dialled is refused on Publish), **Show room prices** switch, up to 8 photos (**Add photo**, **Make first**, **Remove**). One button **Publish my website** / **Publish changes**, which also sends the rooms (names, prices only while shown; at most 30); once online: the address, **Open**, **Copy/Share link**, **Take offline**. |
| S12 | Import drafts | 2 | LLM-extracted bookings awaiting one-tap confirmation |
| S13 | Printer | 2 | 58 mm Bluetooth pairing, test print |
| S14 | Properties switcher | 3 | Pro plan |

## Web

Two separate environments (set-up follows the AppjeBoekhouding site):

* **Public site** (`(site)`): one home page, phone first, few words. Hero with download button (or, until there is a release, straight into the full-screen demo) → works
  with → what you get → three steps → screens (in the visitor's language) → prices (Free, Cloud) → questions → closing call. Menu: logo (home) ·
  How it works · Use it (the prices) · Questions · language fold-out · Sign in; on a phone only logo, language and
  Sign in. The download button starts the APK download directly (`/api/download`) and is also offered
  in a notification that slides in. No separate download or pricing pages (old links redirect).
* **Demo** (`/app?example=1&lang=…`; `/<lang>/demo` redirects there): the app itself, full screen,
  built for the browser (`apps/web/scripts/build-webapp.mjs`, committed in `apps/web/public/app`),
  opened in an example guesthouse of eleven weeks (`packages/core/src/demo.ts`, built with the
  ordinary events). The Homesty mark in the top left corner leads back to the website; under More the
  visitor can start again or start empty and go through the set-up. Everything stays in that browser.
* **A guesthouse's own page** (`/<lang>/stay/<name>`, later `<name>.<SITES_DOMAIN>`): one format so far
  ("coast"): big picture with name and place, three points, rooms with their price, extras, a few
  facts, and a button that stays in reach to book direct on WhatsApp. Filled today with the example
  guesthouse (`apps/web/src/sites/example.ts`, drawn stand-ins for photos, marked as an example);
  a guesthouse's own page is filled from My website (part of the Cloud plan, shown only while the plan is active) with the owner's own photos. The
  address is the name, or name plus place when the name is taken, then with a number, and last
  with a short random ending, so an address is always found (`slugCandidates` in
  `packages/core/src/sites.ts`). A name in Sinhala or Tamil is written in latin letters for it
  (`romanize`: “නිවස” → `nivasa`, “நிலா” → `nila`).
* **The app in the browser** (`/app?account=1`; signing in on the site lands here): the same build as
  the demo, with the visitor's own guesthouse. The sign-in is the website's (magic link or Google), so
  there is nothing to sign in to twice. Each account keeps its own copy in the browser. An account
  that already has a guesthouse in the Cloud gets that one; an account without one goes through the
  set-up, and the new guesthouse is attached to the account. A guesthouse that exists on a phone but
  never reached the Cloud (no active plan) is not joined: the visitor is told where to switch Cloud
  on. As everywhere, data travels between devices only while the Cloud plan is active. Not in the
  browser: PIN and fingerprint, the Bluetooth printer, the self-update; the browser copy is not
  encrypted. Sign out is under More.
* **Account** (`(app)/account`): plan, payment and deleting Cloud data, in an app frame.

### Countries, topics and languages (search and answer engines)

* **A country** is one file in `apps/web/src/markets/` (address, country code, languages, money,
  prices, booking platforms, and a few paragraphs that are true for that country only) and one
  line in `markets/index.ts`. Everything else follows: its pages, the sitemap, the language links
  for search engines, the footer links and `/llms.txt`.
* **A language** is one file in `apps/web/src/seo/` (next to the site's own `i18n/<lang>.json` and
  the app's translations). The texts are written for any country; what differs comes in as facts.
* **Pages per country**: its home page (`/<lang>/<country>`: "what is the best accounting app for
  a small accommodation in …", answered with what to look for and how the app does it) and four
  topics: bookkeeping, booking-platform commission, profit per guest, working offline. Each page:
  the answer first, a block of plain facts, the explanation, questions, links to the other pages.
  A page says what the app does not do as well. Every statement must be true of the app today.
* **Language stays the same** from the first page to inside the app: the address carries the
  language on the website (`/si/…`), the demo and the app after sign-in are opened with it
  (`/app?…&lang=si`), the set-up screens start in it, and the app's links back to the website
  (sign-in, account, home) use the language the app is showing.
* **The visitor's country** comes with every request from the hosting platform (it is not stored).
  The general pages show the offer of that country when Homesty is offered there, otherwise of the
  first country; a visitor from elsewhere also sees the monthly price in euros or dollars as an
  indication. The language follows the address, then the language of the visitor's browser.
* Before a second country goes live the app itself must handle it: its money as home currency,
  its language in the app and on the screens shown on the pages.
