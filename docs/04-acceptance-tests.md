# Acceptance tests

Implemented in `packages/core/test/acceptance.test.ts` (1–6), `acceptance2.test.ts` (7–9), `taxes.test.ts` (10) and `sales.test.ts` (11) against a
real SQLite database with the production schema. Scenarios 2a, 2b and 7 are also driven through the
real screens in a browser by `apps/mobile/e2e/booking-flow.cjs`, and scenario 8 additionally runs
against real Postgres through the production `sync_push` / `sync_pull` functions in `pg-sync.test.ts`. Every test ends with `expectBalanced()`:
`SUM(base_minor) = 0` over the whole ledger **and** per entry, and no append-only table was mutated.

| # | Scenario | Assertions | Where |
|---|---|---|---|
| 1 | Booking.com, 30 Nov – 3 Dec, 3 × USD 30, 15 % commission, platform collects, payout in January | Nov earned = 1 night (USD 30), Dec earned = 2 nights (USD 60); commission USD 13.50 expensed (4.50 per night); Nov and Dec received = 0; January payout of USD 76.50 brings the Booking.com receivable to exactly 0 in USD **and** LKR | core |
| 2a | Direct guest, LKR folio: 2 × 9 000 + 2 breakfasts × 1 500 + 4 water × 150; pays USD 70 cash @ 300 + LKR 600 cash | Folio total 21 600; balance 0 in every currency; Cash USD +70, Cash LKR +600; water stock −4; cost of sales = 4 × average cost | core |
| 2b | Same, but rate 295 at payment | Payment worth 21 250; **balance due LKR 350** stays on Guest receivable; FX account untouched; nothing written off | core |
| 3 | Guest adds LKR 1 000 tip | Tips payable +1 000; revenue unchanged; cash +1 000 under "held for others"; staff payout → Tips payable 0 | core |
| 4 | Tuk-tuk LKR 4 000, pass-through, commission LKR 500 | Revenue +500 only (Rides & tours commission); Guest receivable unchanged; no partner payable | core |
| 5 | Electricity LKR 12 000 recorded 28 Nov, paid 5 Dec | Nov cost 12 000, Nov paid 0, Dec cost 0, Dec paid 12 000; Supplier payables 12 000 at 30 Nov, 0 after payment | core |
| 6 | Receipt issued, then corrected | Original receipt row byte-identical (same SHA-256); credit note references it; numbers are consecutive with no gap, also after a failed (rolled-back) issue attempt; UPDATE/DELETE on `receipts` aborts | core |
| 7 | Language switched mid-checkout | Checkout draft (tenders, tip, rates) is unchanged after EN → SI → EN; receipt renders in the **guest's** language regardless of UI language | core (`saveCheckoutDraft`, `renderReceiptText`) + browser test of the checkout screen |
| 8 | Full day offline on two devices, then sync | After both devices push + pull: identical row counts and identical trial balance on device A, device B and server; the booking checked in on both devices has its nights posted once; repeating the sync changes nothing; a batch interrupted half-way and resent leaves no duplicates | core (reference server) + `pg-sync.test.ts` (real Postgres) |
| 9 | Free plan: reinstall, restore from backup file | Fresh database after `importBackup` has an identical trial balance, identical row counts and the next receipt number continues the series; wrong passphrase or a flipped byte is rejected | core |
| 10 | Both tax switches on: guests pay VAT 18 % on top, tax on purchases is taken off. Direct guest 1–3 Dec, 2 × LKR 10 000, pays LKR 23 600 cash; repairs bill LKR 11 800 with LKR 1 800 tax on 5 Dec, paid cash | Earned 20 000 (rooms without tax), Taxes payable 3 600; Repairs 10 000, Tax to reclaim 1 800; profit 20 000 − 10 000 = **10 000**. December: tax charged 3 600 − tax on purchases 1 800 = **tax to pay 1 800** (month screen = `taxSummary`). Paying 1 800 from the bank on 10 Jan leaves Taxes payable 0 **and** Tax to reclaim 0 and changes neither the December figures nor January's. The same stay at 11 800 a night with the tax included earns the same 20 000 with the same 3 600 tax. The bill paid later: Supplier payables 11 800 until paid; tax corrected to 1 500 → Repairs 10 300; voided → Repairs, Tax to reclaim, Cash and Supplier payables all 0 | core |
| 11 | Walk-in basket: 2 Cola × 300 + 1 Fanta × 250 (stock 24 and 12, cost 180 and 150), paid LKR 1 000 cash; then changed to 1 Cola; another basket cancelled | One `sale` entry: Drinks 850, **Tips 150**, Cash 1 000; Cola 22, Fanta 11; cost of sales 2 × 180 + 150 = 510. Paid with exactly 850: no tip, no Tips account. Paid USD 2 @ 310 + LKR 300 = 920: tip 70. Changed to 1 Cola: reversal of the whole entry + new sale on the same day; Cola 23, Drinks 550, Tips 150, Cash 700 (300 handed back), cost of sales 330; the receipt that was given gets a credit note; audit `correct_sale`. Cancelled: every account as before the sale, stock 24 and 12. Closed period: change and cancel refused. Guest paying LKR 9 500 for a 9 000 bill: Tips 500, bill settled. Month figures: tips 150 on their own line, inside earned 1 000. Stock bought 24, sold 7 → "17 / 24", bought 12 → "29 / 29" | core + 390 px browser run of the sale, tip, today's list, change and stock screens |

Additional unit tests: one per event mapping (1–12, see `02-event-journal-mapping.md`), money
conversion and rounding, FX on foreign-currency settlement, taxes off/on (exclusive, inclusive,
on service charge), moving-average stock cost, double-booking detection, seasonal rate lookup,
dashboard metrics (occupancy, ADR, RevPAR, break-even, profit per booking, channel mix).
