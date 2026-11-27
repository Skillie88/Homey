# Personal data: Sri Lanka PDPA and transfers outside Sri Lanka

> Engineering summary, **not legal advice**. Researched 27 Nov 2026. The primary Sri Lankan sources
> (dpa.gov.lk, documents.gov.lk, parliament.lk) could not be opened from the build environment, so the
> legal points below rest on search extracts and secondary commentary. Every item marked ⚠ must be
> checked against the gazetted text by Sri Lankan counsel before the Cloud plan is sold.

## 1. What applies and when

| Point | Status |
|---|---|
| Personal Data Protection Act No. 9 of 2022, amended by Act No. 22 of 2025 | In force as law; the 2025 amendment removed the fixed commencement dates |
| Part I (processing principles) and Part III (controllers and processors, **incl. section 26 cross-border**) | Appointed date **1 January 2027** (Gazette Extraordinary 2498/16 of 22 July 2026) ⚠ |
| Part II (data-subject rights), Part IV (marketing), Part VII (penalties, up to LKR 10 million per non-compliance) | Await a further order; none found as of October 2026 ⚠ |
| Data Protection Authority | Operating since 2023 |

So "key provisions effective 1 January 2027" is right for the duties that matter to us as a processor
(security, processing contract, cross-border), but not yet for rights requests and fines. We build for
the full Act anyway.

## 2. Roles

* **Guesthouse owner = controller.** They decide which guest data to keep and why.
* **We (Cloud plan) = processor.** We store and sync on the owner's instructions.
* **Free plan = no processing by us at all.** Data never leaves the phone; we are only the software
  vendor. The first-launch notice says so and makes the owner's responsibility explicit.
* **Sub-processors** (Cloud only): Supabase (database, auth, storage), Vercel (website, API routes),
  Stripe (billing data of the *owner*, not of guests), LLM provider (only when the owner uses e-mail /
  screenshot import).

## 3. Cross-border transfers (section 26) – how the product complies

There is no data centre of our sub-processors in Sri Lanka, so Cloud data is stored abroad. What the
amended section 26 requires, as far as could be established ⚠:

* no localisation duty for private-sector controllers/processors;
* the adequacy-decision route of the 2022 text is gone; transfers must rest on **instruments specified
  by the Authority that give binding and enforceable commitments from the recipient** (contract
  clauses, codes, certification). The implementing directive is still a *draft* (consultation
  2 Oct 2024); DPA Circular 01/2026 restates the duty. No approved standard clauses exist yet;
* derogations (explicit informed consent, contract with the data subject, …) exist but should not be
  the main route.

What we do:

1. **One region, chosen at project creation and never moved**: Supabase `ap-south-1` (Mumbai) —
   nearest, lowest latency from Sri Lanka. Vercel functions pinned to the nearest region (`bom1`).
   Backups stay in the same region.
2. **Contract chain**: owner ↔ us: Data Processing Agreement with a cross-border annex (template at
   `/legal/dpa` on the website, accepted when subscribing). Us ↔ Supabase / Vercel / Stripe / LLM
   provider: their DPAs with transfer clauses, signed and kept on file. The annex lists country,
   recipient, categories of data and safeguards.
3. **Transfer impact assessment** kept with the DPA file (what is transferred, to whom, risks,
   safeguards); re-run when a sub-processor or region changes.
4. **Minimise what leaves the phone**:
   * passport numbers are encrypted with a key that exists only in that phone's Android Keystore —
     the cloud (and backup files) only ever hold ciphertext nobody else can read; passport photos are
     never synced;
   * the e-mail import strips passport and card numbers **before** the text goes to the LLM, and the
     owner must confirm every draft booking;
   * staff devices only receive the tables their role needs.
5. **Encryption**: TLS in transit; database and backups encrypted at rest; the phone database is
   SQLCipher-encrypted.
6. **When the directive is finalised**: replace the annex with the Authority's instrument and
   re-paper sub-processors. Tracked as a launch blocker for Cloud.

Open question for counsel ⚠: section 26 makes compliance with Part II a transfer condition while
Part II is not yet in force.

## 4. Other duties and where they live in the product

| Duty | Implementation |
|---|---|
| Lawful basis | Guest register: contract with the guest and SLTDA licensing conditions (name, nationality, passport/NIC number, dates). Passport *photo*: not shown to be required anywhere → only with explicit consent. ⚠ No statute-level duty for hotel keepers was confirmed. |
| Consent, explicit and recorded | Passport section in the guest screen: consent text with the deletion date, tick box, `consent_at` stored, action in the audit log |
| Retention limitation (s. 9) | `passport_retention_days` (default 90) → automatic purge on app start (`purgeSensitive`), manual "delete now"; financial records are kept because they are the owner's accounts |
| Special categories (s. 56) | Passport numbers are not listed; children's data is. We store number of children only, no names or ages |
| Security (s. 10/22) | SQLCipher, Keystore, PIN/fingerprint, roles, append-only ledger, audit log, RLS per property |
| Processor contract (s. 21/22) | DPA template: subject matter, duration, nature and purpose, data types, data subjects, instructions-only processing, confidentiality, sub-processors, assistance, return/erasure |
| Breach notification (s. 23) | Runbook: notify the affected owners (controllers) without undue delay; draft rules speak of 72 hours to the Authority ⚠ |
| Access / portability / erasure (Part II) | Owner: export everything (CSV, backup file, `export_my_data`); **Delete my cloud data** in the app and on the website → `delete_my_data` purges the property from Postgres and Storage and records the request. Guest requests go to the owner, who can edit, export or delete a guest's personal fields; ledger rows keep amounts but the guest's personal fields can be blanked |
| DPO (s. 20) | Probably not required at our scale ⚠ thresholds are in draft rules; name a privacy contact anyway |
| DPIA (s. 24) | Not triggered by bookkeeping; one-page assessment for the LLM import kept on file |

## 5. Before selling the Cloud plan

- [ ] Counsel review of this page, the DPA template and the privacy policy
- [ ] Sign sub-processor DPAs; record region and transfer annex
- [ ] Publish privacy contact and sub-processor list
- [ ] Breach runbook with contact list
- [ ] Re-check for the final cross-border directive and any commencement order for Parts II / VII
