# Acceptance tests

Implemented in `packages/core/test/acceptance.test.ts` (1–6) and `acceptance2.test.ts` (7–9) against a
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

Additional unit tests: one per event mapping (1–12, see `02-event-journal-mapping.md`), money
conversion and rounding, FX on foreign-currency settlement, taxes off/on (exclusive, inclusive,
on service charge), moving-average stock cost, double-booking detection, seasonal rate lookup,
dashboard metrics (occupancy, ADR, RevPAR, break-even, profit per booking, channel mix).
