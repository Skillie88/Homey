# Event → journal mapping

Every user action calls exactly one function in `packages/core/src/events/`, which writes the business
rows, **one balanced journal entry per economic event**, and an audit-log row in a single transaction.
`Dr` = debit, `Cr` = credit. All amounts are stored in the transaction currency and in LKR.
Each mapping has a unit test in `packages/core/test/events.test.ts` that ends with `trial balance = 0`.

## Chart of accounts (default, editable, translated)

| Code | Key | Name | Type | F/V |
|---|---|---|---|---|
| 1000 | `cash_lkr` | Cash drawer LKR | Asset (money) | |
| 1010 | `cash_usd` | Cash USD | Asset (money) | |
| 1020 | `cash_eur` | Cash EUR | Asset (money) | |
| 1100 | `bank` | Bank | Asset (money) | |
| 1150 | `card_clearing` | Card clearing | Asset (money) | |
| 1200 | `guest_receivable` | Guest receivables | Asset | |
| 121x | `platform_receivable:<channel>` | Platform receivable – Booking.com / Agoda / Airbnb … | Asset | |
| 1300 | `inventory` | Inventory | Asset | |
| 1400 | `prepayments` | Prepayments | Asset | |
| 1450 | `tax_reclaim` | Tax to reclaim (tax on purchases) — created when the owner switches tax on purchases on | Asset | |
| 2000 | `guest_deposits` | Guest deposits (unearned) | Liability | |
| 2100 | `tips_payable` | Tips payable to staff | Liability | |
| 2110 | `service_charge_payable` | Service charge payable to staff | Liability | |
| 2200 | `taxes_payable` | Taxes payable | Liability | |
| 2300 | `partner_payable` | Driver / partner payable (pass-through) | Liability | |
| 2400 | `supplier_payable` | Supplier payables | Liability | |
| 2500 | `commission_payable` | Platform commission payable | Liability | |
| 3000 | `owner_capital` | Owner capital | Equity | |
| 3100 | `owner_drawings` | Owner drawings | Equity | |
| 4000 | `rev_rooms` | Rooms | Revenue | |
| 4100 | `rev_breakfast` | Breakfast | Revenue | |
| 4110 | `rev_meals` | Meals | Revenue | |
| 4120 | `rev_drinks` | Drinks | Revenue | |
| 4130 | `rev_laundry` | Laundry | Revenue | |
| 4140 | `rev_rides` | Rides & tours commission | Revenue | |
| 4190 | `rev_other` | Other extras | Revenue | |
| 4200 | `rev_fees` | Cancellation & no-show fees | Revenue | |
| 4300 | `rev_tips` | Tips (paid above the bill) — created at the first tip | Revenue | |
| 4900 | `rev_discounts` | Discounts given (contra-revenue) | Revenue | |
| 5000 | `exp_commission` | Platform commission | Expense | V |
| 5100 | `exp_cogs_food` | Food & drink cost of sales | Expense | V |
| 5110 | `exp_laundry_supplies` | Laundry & cleaning supplies | Expense | V |
| 5190 | `exp_shrinkage` | Stock shrinkage | Expense | V |
| 6000 | `exp_wages` | Staff wages | Expense | F |
| 6100 | `exp_electricity` | Electricity | Expense | V (switchable) |
| 6110 | `exp_water` | Water | Expense | V |
| 6120 | `exp_gas` | Gas | Expense | V |
| 6130 | `exp_internet` | Internet & phone | Expense | F |
| 6200 | `exp_rent` | Rent / lease | Expense | F |
| 6210 | `exp_licences` | Licences & registration | Expense | F |
| 6300 | `exp_repairs` | Repairs | Expense | F |
| 6400 | `exp_bank_fees` | Bank & card fees | Expense | V |
| 6500 | `exp_marketing` | Marketing | Expense | F |
| 6900 | `exp_fx` | FX loss / gain | Expense | – |
| 6910 | `exp_cash_short` | Cash over / short | Expense | – |
| 6990 | `exp_other` | Other costs | Expense | F |

Three accounts were added to your list because the events need them: **Cancellation & no-show fees**,
**Discounts given**, **Stock shrinkage** / **Cash over/short**.

## Mappings

### 0. Opening balances (setup)
`Dr Cash drawer (per currency) + Dr Bank (rupees) / Cr Owner capital` · cash category `opening` ·
`setOpeningCash`, dated on the first day in the books. A dollar or euro amount is valued at the rate typed
on the screen (saved as that day's rate) or else the stored rate of that day, never a later one. All zero is
an answer too ("I had none"): nothing is booked, the audit row `opening_cash` remembers it
(`openingCashGiven`), so the screen and the cash count stop asking.

### 1. Deposit received before arrival — `receiveDeposit`
`Dr Cash | Bank | Card clearing  /  Cr Guest deposits` (dimension: booking) · `deposit_received`.
Not revenue. Appears in **Received** on the day the money arrives.

### 2. Nights stayed — `checkIn` (and `changeStay`)
One entry **per night, dated the service date**:

* pay at property: `Dr Guest receivable / Cr Rooms`
* platform collects: `Dr Platform receivable (channel) / Cr Rooms`

Each night at its own price: a booking priced by the calendar (`nightPrices`: a season of the room, a
season of all rooms, the room's price, each by the night's own date) keeps that list (`bookings.night_rates`);
a typed price is one price for every night. 13 → 17 December with "High" from 15 December at 15 000 and
the room at 9 000: 9 000 + 9 000 + 15 000 + 15 000 = 48 000. The commission is a percentage of the nights'
total and is spread over the nights by their price. Changing the stay keeps the price of every night it
keeps; a night added is priced by its own date when the booking has a list, at its one price otherwise.
An app without the column (before schema 5) posts `rate_minor`, the list's rounded average, for every night:
the stay's total is the same within a cent a night, only the split per night differs.

Posted at check-in for the whole stay; shortening or extending the stay voids / adds nights. Entry IDs
are deterministic (`booking, date, stay_rev`) so a double check-in on two devices cannot double-post.
With taxes on: `Cr Rooms` (net) `+ Cr Taxes payable`; with service charge on: `+ Cr Service charge payable`.
At check-in any deposit is applied: `Dr Guest deposits / Cr Guest receivable` (± FX difference).

### 3. Extra sold — `addExtra`
`Dr Guest receivable / Cr <extra's revenue account>` (dimension: booking, extra item).
If the extra is stock-linked, in the same entry: `Dr Cost of sales / Cr Inventory` at moving-average
cost, plus a negative `stock_movements` row. Walk-in sale without a booking: `Dr Cash / Cr revenue`
(`addExtra` with `paidNow`, one product; the sale screen uses the basket of 3a).
A product in a group posts exactly the same, under its own id and price; a group itself is never sold
(`group_not_sold`). Unlinking the stock (`linkStock(…, null)`) only changes later sales: they post no
cost of sales and take nothing from stock. In the profit figures a sale that took nothing from stock
counts the product's estimated cost; one that did counts the booked cost of sales (decided per sale, so
linking or unlinking later never counts a piece twice).

### 3a. Walk-in basket sale — `sellBasket`, `correctSale`, `cancelSale` (tests: `sales.test.ts`)
A sale to someone who is not staying is a basket paid at once: **one entry for the whole basket**
(`event_type = 'sale'`, `source_table = 'sale'`, entry id = sale id), with
`Dr Cash | Card clearing | Bank (each tender, its own currency at the payment rate) / Cr <revenue of each product> (+ service charge, tax)`,
`Dr Cost of sales / Cr Inventory` for stock-linked products (stock leaves at the moment of the sale) and
`Cr Tips` for everything received above the total (in LKR, after converting each tender at the rate used
for the payment). Less than the total is refused (`sale_short`): there is no bill to carry a balance.
Each product is a `folio_lines` row without booking and each tender a `payments` row of kind `sale`; both
carry the sale's entry id, so no table of its own is needed. Example: 2 Cola × 300 + 1 Fanta × 250 paid
LKR 1 000 → `Dr Cash 1 000 / Cr Drinks 850 / Cr Tips 150` + `Dr Food & drink cost of sales 510 / Cr Inventory 510`.

* Change afterwards (`correctSale`: quantities, a line left out, the payment): the whole sale entry is
  reversed (`sale_reversal`, dated the sale's day), every line and payment gets a `voids` row, the stock
  goes back (`restoreStock`), a given receipt gets a credit note, and the sale as it should be is booked
  as a new sale on the same day; audit `correct_sale` with the old and new id. When the screen gives no
  payment, the tip stays and the difference goes back in the sale's own money. 1 Cola less →
  `Dr Drinks 850, Tips 150 / Cr Cash 1 000` (and stock back) + `Dr Cash 700 / Cr Drinks 550, Tips 150`.
* Cancel (`cancelSale`): the reversal alone; nothing is left on any account, stock is full again; audit `cancel_sale`.
* Both are refused in a closed period (`period_locked`). A single line of a sale cannot be voided on its own (`use_correct_sale`).

### 4. Ride / tour arranged — `addRide`
* **Mode A – pass-through** (guest pays the driver): only our commission is recorded.
  `Dr Cash (commission handed over) | Dr Driver/partner payable (driver still owes it) / Cr Rides & tours commission`.
* **Mode B – we collect**: `Dr Guest receivable (full fare) / Cr Driver/partner payable (fare − commission) + Cr Rides & tours commission`.
  Paying the driver: `Dr Driver/partner payable / Cr Cash` · `pass_through_out`.
* One account holds both directions, so `driverBalances` tells them apart by the entries: commission a driver
  still owes us (mode A "owed", less what was handed over) and fares we hold for drivers (the rest). "Driver gave
  me my commission" (`collectPartnerCommission`, `Dr Cash / Cr Driver/partner payable`) takes at most the
  commission still owed (`exceeds_balance` otherwise: more would become money "to give to drivers"); "Pay a
  driver" at most the fares held. Money shows both figures, never netted.

### 5. Platform commission — posted with each night
Commission = `commission_minor` or `commission_bps × room total`, spread per night (remainder on the last night).

* platform collects: `Dr Platform commission / Cr Platform receivable (channel)`
* pay at property: `Dr Platform commission / Cr Platform commission payable`; paying the monthly
  invoice: `Dr Commission payable / Cr Bank` · `commission_payment`.

### 6. Platform payout received — `recordPayout`
`Dr Bank / Cr Platform receivable (channel, per booking)` · `platform_payout`.
Difference between the LKR received and the carrying value → `FX loss/gain`; an amount the platform
withheld (transfer fee) → `Bank & card fees`.

### 7. Checkout payment — `takePayment`
Any number of tenders (currency × method), each at **today's rate, editable**:
`Dr Cash LKR | Cash USD | Cash EUR | Card clearing | Bank  /  Cr Guest receivable` · `guest_receipt`.
A tender first settles charges in its own currency one-for-one, then other currencies by LKR value at
the checkout rate. If a foreign-currency charge was booked at a different rate than the one it is paid
at: `Dr/Cr FX loss/gain`. **Underpayment is never written off** – the remainder stays on Guest
receivable and shows as balance due. Overpayment stays as a credit (change due / refund), unless
`overpaidAsTip` is set (the checkout screen does): then what is received above what is due is a tip,
`Cr Tips` in LKR in the same entry. A bill of 9 000 paid 9 500 → `Dr Cash 9 500 / Cr Guest receivable 9 000 / Cr Tips 500`.
Paid in two currencies, the tip is what is left after converting each tender at the payment rate.
**Rounding is not a tip** (`splitOverpayment`): what is paid above the bill by less than the smallest unit of
the foreign money paid in is booked like any other exchange difference, `Cr FX loss / gain` in the same entry,
never as a tip or a credit. LKR 29,255 paid with USD 95.92 at 305 (LKR 29,255.60) → `Cr FX loss / gain 0.60`.
"Rest in USD" asks for the smallest amount that covers the rest (`fromBaseCovering`), so it never falls short.
Switching the currency of a line whose amount the app filled in (the rest, a sale's prefilled total) fills the
rest in the new currency (`restInCurrency`; emptied while it has no rate); an amount the owner typed is kept.
**A tip larger than the bill is asked about** (`tipNeedsAsk`, tests: `tip-ask.test.ts`): at least LKR 5,000
(the largest note) and more than what was due asks once before saving, “LKR … more than the bill. Save it as a
tip for you?” (checkout, walk-in sale, changing a sale). A generous tip is a share of the bill or change below
one note; more than the whole bill is almost always money typed in the wrong currency.
The same holds for a walk-in sale (3a).

### 8. Tip and service charge — `addTip`, `payOutTips`
Two different tips. **Paid above the bill** (sale and checkout, see 3a and 7) is the owner's income:
`Cr Tips` (4300), its own line in the month figures (`monthSummary().tips`) and the accountant report, not
part of rooms or products. **Tip for staff** (the checkout's separate field):
`Dr Cash / Cr Tips payable to staff` · `tip_in` — never revenue.
Payout: `Dr Tips payable / Cr Cash` · `tip_payout`.
Service charge (optional %): added to each charge as `Cr Service charge payable to staff`; payout
`Dr Service charge payable / Cr Cash` · `service_charge_payout`.

### 9. Expense — `recordExpense`, `payExpense`
* paid now: `Dr <expense account> / Cr Cash | Bank` · `expense_payment`
* paid later: `Dr <expense account> / Cr Supplier payables` (cost on the bill date); then
  `Dr Supplier payables / Cr Cash | Bank` · `supplier_payment`, `cash_ref_account_id` = the expense account.
  A dollar or euro bill paid in rupees (`payExpense` with `payCurrency` LKR, cash or bank): the rupees are the
  bill at the rate on screen; the payable is relieved at its carrying value and the difference is FX
  (`Dr Supplier payables EUR 30 (9 900) + Dr FX 300 / Cr Cash LKR 10 200` at 340 for a bill booked at 330).
* with tax on purchases on and a tax in the amount (`taxMinor`, also on `confirmDraft`): the debit is split,
  `Dr <expense account> amount − tax + Dr Tax to reclaim tax / Cr Cash | Bank | Supplier payables amount`.
  The tax line is in LKR at the cost's rate (a claim on the tax authority), the cost line carries the rest.
  The bill, the payment and "paid" stay the full amount. Example: 11 800 with 1 800 tax →
  `Dr Repairs 10 000 + Dr Tax to reclaim 1 800 / Cr Cash 11 800`.
* correcting the tax — `changeExpenseTax`: the difference, `Dr Tax to reclaim / Cr <expense account>` (or the
  reverse when it goes down) · `expense_tax_change`, on the bill date (first open day if locked), source = the expense.
* void — `voidExpense`: reverses every entry of the expense (cost, payments, tax corrections), so nothing is left.

### 10. Stock — `purchaseStock`, `countStock`, `startStock`
Purchase: `Dr Inventory / Cr Cash | Bank | Supplier payables` · `stock_purchase`.
Stock already owned (the stock screen's "I already had it", and `startStock`): `Dr Inventory / Cr Owner capital` · `opening_stock`.
`startStock` ("Keep stock of this" + "How many do you have now?" on a product, "How many now?" in the set-up)
makes a stock item named after the product, links it (one piece per sale) and records the quantity this
way at the product's estimated cost: Cola, 24 pieces, costs 180 → `Dr Inventory 4 320 / Cr Owner capital 4 320`;
two sales → `Dr Food & drink cost of sales 360 / Cr Inventory 360`, 22 left worth 3 960. With an estimated
cost of 0 only the quantity is recorded (no entry), and its sales cost 0 until stock is bought.
Count lower than book: `Dr Stock shrinkage / Cr Inventory` at average cost (higher: the reverse).
Stock is shown as **now / at last refill** (`stockAtLastRefill`, `stockFigure`): the quantity on hand and the
quantity right after the most recent purchase or starting stock, summed from `stock_movements` in the order
they happened (never stored). Bought 24, sold 7 → "17 / 24"; bought 12 more → "29 / 29"; no refill yet → "17".

### 11. Owner money — `ownerDrawing`, `ownerContribution`
`Dr Owner drawings / Cr Cash | Bank` · `owner_drawing` — **not an expense**, not in profit.
Dollars or euros taken out leave at what they are worth in the drawer (its average rate), so no exchange gain or
loss arises; the screen asks for no rate, except when no rate of that day is known (fewer in the drawer than taken).
`Dr Cash | Bank / Cr Owner capital` · `owner_capital`.

### 12. Refund, discount, no-show, cancellation
* Discount: `Dr Discounts given / Cr Guest receivable`. With service charge and tax on, they come off with it:
  1 000 off with 10 % service and 18 % tax on top → `Dr Discounts given 1 000 + Dr Service charge payable 100 + Dr Taxes payable 180 / Cr Guest receivable 1 280`.
  The checkout screen shows `previewCheckout` (discount, deposits and credits first, then the tenders, the same
  pricing and allocation as the posting), so "To pay now" is what is booked and no difference turns into a tip.
  A discount is never more than the bill (`discountLimit`, tests: `discount-limit.test.ts`): what the nights it is
  taken off cost before service charge and tax (platform-collected nights are not the guest's), less discounts
  already given; payments do not count. 100 % is possible; more is refused (`discount_too_large`, “The discount
  is more than the bill.” at the field, on the checkout and on the bill's own discount button), so a discount
  never books credit beyond what was charged or negative tax. The checkout never hides the core's figure: below
  zero it shows “Credit for guest LKR …” (also for a deposit above the bill), never “The bill is settled”.
* Refund of a credit balance: `Dr Guest receivable / Cr Cash` · `refund`. Refund of an unused deposit: `Dr Guest deposits / Cr Cash` · `refund`.
* Cancellation: unposted nights simply never post; a kept deposit: `Dr Guest deposits / Cr Cancellation & no-show fees`.
* No-show fee: `Dr Guest receivable | Platform receivable / Cr Cancellation & no-show fees` (deposit applied first).
  The fee is what the guest owes for not arriving and the deposit pays it: deposit 5 000, fee 5 000 → nothing
  owed, nothing left to give back; fee 3 000 → 2 000 of the deposit stays to give back; fee 8 000 → 3 000 owed.
  The no-show screen asks only for the fee. Keeping part of the deposit as well is only possible for what the
  fee left of it; more is refused with “The fee is already paid from the deposit. LKR 0 of it is left.”
  (`deposit_used_by_fee`), so the kept deposit is never a second fee on top.
* Void of any charge (before receipt) or credit note (after receipt): the exact reverse of the original
  entry, dated the original date unless that period is locked, linked by `reverses_entry_id`, reason mandatory.
* Credit note (`issueCreditNote`, tests: `credit-note.test.ts`): reverses only the lines the owner chose as
  wrong on the stay's newest receipt (`creditableLines`); the rest of the stay stays in the books. Nothing is
  chosen for the owner; "The whole receipt was wrong" is its own choice (all lines). Before confirming the
  screen shows `previewCreditNote`: what comes off the bill and whether the guest then has credit, still owes,
  or neither. Night 9 000 + breakfast 1 500 paid 10 500, breakfast credited → `Dr Breakfast 1 500 / Cr Guest
  receivable 1 500`: credit 1 500 for the guest, earned 9 000. A line on a receipt already given is never just
  voided (`use_credit_note`), also not by changing the dates of a stay that has left. While the stay's newest
  document is a credit note (`bookingCorrection`, also for whole-receipt credit notes of earlier versions) the
  bill of a stay that has left offers to add extras, change the stay and make a new receipt, next to giving the
  credit back. Each credited night has its own **Put the night of … back** (`putNightBack`, tests:
  `put-night-back.test.ts`): asked at its own price (the booking's price for that date, a season price for a
  stay priced night by night), which the owner may change; only that night is posted again, with its share of
  the commission (a percentage follows the new price, a fixed commission keeps the night's share), and the
  booking keeps that price for that date. Changing the stay after leaving leaves the nights still on a receipt
  given exactly as they are and changes only the rest (credited nights back, nights added or taken off that
  are on no receipt); moving or repricing a night that is on a receipt given is still refused
  (`use_credit_note`). The new receipt shows the bill as it stands and replaces the corrected one.

### Other cash events
* Bank deposit / change between drawers — `transferMoney`: `Dr Bank / Cr Cash` · `transfer`. From a
  foreign drawer the carrying value is relieved at average rate; difference → FX.
* Card settlement — `settleCard`: `Dr Bank + Dr Bank & card fees / Cr Card clearing` · `card_settlement`.
* Cash count — `countCash`: difference `Dr/Cr Cash over/short / Cash drawer` · `cash_count`. The amount
  counted must be typed ("0" for an empty drawer; an empty field is refused). A large difference is asked
  once before it is booked (`previewCount`): at least LKR 5,000 (a whole top note is never loose change),
  or more than a tenth of what the books expect from LKR 1,000 on (so a first count of a drawer the books
  think is empty asks too): "LKR … is missing. Save it as a shortage?".
* Tax payment — `payTaxes`: `Dr Taxes payable / Cr Bank` · `tax_payment`. When Tax to reclaim has a balance it
  is taken off in the same entry, as far as Taxes payable still has room after the payment:
  `Dr Taxes payable (paid + taken off) / Cr Tax to reclaim (taken off) / Cr Bank (paid)`.

## Taxes (off by default)

`taxes` is empty/disabled on a new property, so no tax lines are ever produced. When the owner enables
one (e.g. VAT 18 %, service charge 10 %), each charge is split at posting time:

* exclusive tax: guest is charged `net + tax`; `Cr revenue net`, `Cr Taxes payable tax`.
* inclusive tax: guest is charged the listed price; `Cr revenue price − tax`, `Cr Taxes payable tax`.
* `on_service_charge = 1` computes the tax on `net + service charge` (the usual Sri Lankan sequence).

### Tax on purchases (off by default)

`property.input_tax = 1` ("I take the tax on my purchases off", needs a tax switched on) lets a cost carry
the tax inside its amount (see 9). With it off, `taxMinor` is refused and nothing changes.

### Tax figures (`taxSummary`)

For a stretch of days, on the earned basis like profit: **tax charged** = credits to Taxes payable by service
date, **tax on purchases** = debits to Tax to reclaim by bill date, **tax to pay** = charged − on purchases
(negative = to get back). `tax_payment` entries are left out of both. Shown on the month screen, the
dashboard and in the monthly report while a tax is on or the period has tax figures.

Tax filing itself is out of scope; the Taxes payable and Tax to reclaim ledgers give the accountant the numbers.

## Electricity and water in the profit per guest (`utilityShares`, tests: `utilities.test.ts`)

No journal entry. The bills are booked as any cost (9, categories Electricity 6100 and Water 6110); this
rule only decides which stay carries how much of them in the profit per guest and per room (`profitBy`,
`bookingProfit`). The month figures, the P&L and the month totals do not change: it is the same money,
divided differently. Both categories are left out of the general fixed-cost share, also when marked
fixed, so they are never counted twice.

Per calendar month (the part of it inside the period asked for) and per utility, each on its own:

* **Nothing set up** (no contract, no usage): the month's bills on that category are spread over the
  month's stays by nights.
* **Optional contract** (`property.elec_*` / `water_*`, screen S4a): a fixed price per month and a price per
  unit, either may be empty. For part of a month the fixed price counts for those days only.
* **Optional usage per stay** (`bookings.*_used_milli`, folio B2). A stay with its usage entered, while the
  contract has a price per unit, costs **usage × price per unit + its share by nights of the fixed price**.
  Usage belongs to the whole stay: a stay that crosses months puts each month's part by its nights there.
* **The rest** of the month's cost goes by nights to the stays without usage entered, never below 0. The
  month's cost is its bills on that category, or the contract's fixed price while the month has no bill
  (yet). When every stay of the month has its usage entered, what is left of the bills stays with the
  month and no guest carries it.
* Usage without a price per unit is not used; the stay counts as one without usage.

Example (tested): 30,000 electricity in a month, stays of 10, 5 and 5 nights. Nothing set up: 15,000,
7,500, 7,500. Contract 6,000 + 50 per kWh and the first stay used 200 kWh: 10,000 + 3,000 = 13,000, the
other two (17,000 left) 8,500 each.

Behind the “i” on S4a: “A guest whose use you enter pays for that use. Only the profit per guest
changes, not your books.”

