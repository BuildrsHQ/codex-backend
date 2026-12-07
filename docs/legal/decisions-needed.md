# Publishing Checklist — Decisions Recorded & Open Items

Recorded 2026-10-18 · Source files: `docs/legal/privacy-policy.md`, `docs/legal/terms-of-service.md`, `docs/legal/cookie-notice.md`, `docs/ops/secret-rotation.md`

**How to use:** `[x]` = decision recorded and applied to the drafts; `[ ]` = still open. Lines marked **Check:** are confirmations that must not be skipped before publishing. Counsel items: PP-7 (contracts), PP-8, PP-9, ToS-8, ToS-9.

---

## A. Privacy Policy (`docs/legal/privacy-policy.md`)

- [x] **PP-1 · Effective date** → **November 1, 2026** — applied.
- [x] **PP-2 · Legal entity name** → **CODEX ENTERPRISE LIMITED** — applied.
- [x] **PP-3 · Company mailing address** → **6 Igbile Street, Off Abuloma Road** — applied. **Check:** full postal form (city/state/country) for publication.
- [x] **PP-4 · Privacy contact email** → **privacy@buildrshq.dev** — applied.
- [x] **PP-5 · EEA/UK targeting** → **Yes** — "Notice to European users" section kept. EU/UK representative remains optional (counsel).
- [ ] **PP-6 · Printable copy** → approved ("we should have one"). **To do at publication:** generate the print-ready PDF from the final text and link it. Placeholder left in the doc.
- [x] **PP-7 · AI-provider training position** → **"No model training on your data"** — claim applied (AI features section + third-party list; mirrored in ToS 5.2). **Check:** counsel/procurement confirms the five providers' API terms still prohibit training.
- [ ] **PP-8 · U.S. state privacy paragraph** → **draft wording written into the doc** (state rights list + no-sale statement + appeal + authorized agents); awaiting your read; counsel review after approval.
- [x] **PP-9 · International transfer mechanism** → **Standard Contractual Clauses** — applied (incl. UK Addendum where applicable).
- [x] **PP-10 · Hosting provider + region** → **Render, Virginia (US East)** — applied.
- [x] **PP-11 · Backup retention window** → real numbers applied from the MongoDB Atlas snapshot schedule: **hourly 7 days · daily 7 days · weekly 4 weeks · monthly 12 months · yearly up to 1 year**. **Check:** these apply to dedicated clusters (M10+); shared/free tiers keep no backups — confirm your cluster tier and any Render disk snapshot retention (ties to launch item 12).
- [x] **PP-12 · Meilisearch hosting** → **own infrastructure** — applied.
- [x] **PP-13 · TURN relay operator** → **Hetzner (own infrastructure)** — applied.
- [x] **PP-14 · Payment processors** → **Flutterwave + Paystack; card/bank data never reaches our systems** — applied. Stripe kept disclosed for now (trial-billing + legacy webhook routes still mounted). **Check:** keep the Stripe sentence until those paths are decommissioned; add provider privacy-policy links at publication.
- [x] **PP-15 · Export** → decision recorded: **no self-service export provision**. ⚠ **Conflict to resolve:** an authenticated export endpoint exists (`GET /api/profile/export`, `routes/profile.js:253`, mounted `server.js:422`, and it is a prod smoke-test step in the launch runbook). Choose one: **(a)** keep the endpoint internal-only and keep the current wording (it stays as a rights-request fulfillment tool), **(b)** remove the endpoint before publishing, or **(c)** expose it in the UI and document it instead. The draft currently reflects (a) with a marker.

## B. Terms of Service (`docs/legal/terms-of-service.md`)

- [x] **ToS-1 · Version date** → **November 1, 2026** — applied.
- [x] **ToS-2 · Legal entity name** → **CODEX ENTERPRISE LIMITED** — applied.
- [ ] **ToS-3 · Policy URLs** → recorded as "*"; placeholders used: `https://buildrshq.dev/privacy` and `https://buildrshq.dev/cookies`. **Check:** confirm the final URLs at publication.
- [x] **ToS-4 · Refunds** → **Option B** (discretionary refunds) applied; contact **hello@buildrshq.dev**, 30-day window. **Check:** confirm the alias exists and the 30-day window is what you want.
- [x] **ToS-5 · AI-output/training claim** → same as PP-7 — applied.
- [x] **ToS-6 · Liability cap** → **$500** applied, interpreted as a straight cap ("up to $500"); the old greater-of-$50-or-6-months-fees formula was removed. **Check:** confirm this interpretation.
- [x] **ToS-7 · SLA** → **99.9% monthly availability** drafted as a commitment/target (excludes maintenance and outside factors; no credits). **Check:** confirm wording suits (a binding credit-backed SLA would need more machinery).
- [x] **ToS-8 · Arbitration** → **JAMS** selected; seat Lagos, Nigeria; notices/opt-out → admin@codexincenterprise.online + registered address. **Check (counsel):** JAMS with a Nigeria-governed agreement and Nigerian seat is an unusual combination — confirm administering rules and seat, or consider Nigeria Arbitration and Mediation Act 2023 arbitration.
- [x] **ToS-9 · Governing law + venue** → **Federal Republic of Nigeria** — applied. **Check (counsel):** confirm venue detail (e.g. Lagos Division).
- [x] **ToS-10 · California notice** → applied (CODEX ENTERPRISE LIMITED, address, hello@buildrshq.dev).
- [x] **ToS-11 · Additional states** → **deleted ("Null for now")**.
- [x] **ToS-12 · Accessibility contact** → applied (**davidejoymene1@gmail.com**, **+2348133768311**).
- [x] **ToS-13 · Copyright** → **© 2026 CODEX ENTERPRISE LIMITED** — applied.
- [x] **ToS-14 · Legal contact** → applied (**6 Igbile Street, Off Abuloma Road**, **admin@codexincenterprise.online**).
- [x] **ToS-15 · Guardrail** — cancellation promise still true: recurring is scheduler-controlled and cancellation marks pending charges cancelled (verified 2026-12-07). Recheck if provider billing changes.

## C. Cookie Notice (`docs/legal/cookie-notice.md`)

- [x] **CN-1 · Company name** → **CODEX ENTERPRISE LIMITED** — applied.
- [x] **CN-2 · Contact email** → **privacy@buildrshq.dev** — applied.
- [x] **CN-3 · Last modified** → **October 18, 2026** ("today's date"). Optional: switch to **November 1, 2026** for consistency with the policy effective date.
- [x] **CN-4 · Editor-draft secret-file exclusion** → **Confirmed** — matches frontend behavior (scrub commit `a11028c` + tests). Marker removed.

## D. Ops docs (no legal review needed)

- [ ] **OPS-1 · Who holds Render env access / executes secret rotation** — recommend at least two trusted people; record names in your own records, not in the doc.
- [ ] **OPS-2 · Owner for the quarterly rotation reminder.**

---

**Pre-publish tasks (apply to every document):** remove all remaining `[[...]]` markers; delete the "How to use this file" preambles; add provider policy links (OVHcloud, MongoDB Atlas, Cloudflare R2, Flutterwave, Paystack, AI providers, Resend, Gravatar, Metered, Sentry); generate the printable Privacy Policy PDF (PP-6); counsel pass on PP-7/PP-8/PP-9/ToS-8/ToS-9; confirm final public URLs.

---

## E. Review pass — 2026-12-01 (see `compliance-review.md`)

Applied to the drafts (factual accuracy + jurisdictions):
- [x] **Hosting corrected** — Render (Virginia) → **OVHcloud (Sydney, Australia) + MongoDB Atlas + Cloudflare R2**.
- [x] **TURN operator corrected** — Hetzner own infra → **Metered (metered.ca / *.metered.live)**.
- [x] **AI providers updated** — added **OpenRouter (aggregator) + Hugging Face**; removed standalone OpenAI (reached via OpenRouter).
- [x] **Sentry activated** — crash-diagnostics disclosure made live (Sentry is enabled in prod; satisfies the launch rule "don't enable Sentry until disclosed").
- [x] **Analytics wording** — "no product analytics" softened to "no third-party advertising/analytics trackers", plus disclosure of internal aggregate usage metrics.
- [x] **Meeting transcripts + 2FA + sign-out lockout** added to collected data; retention rows added.
- [x] **Nigeria NDPA 2023** section added (rights, NDPC complaint, transfers, registration/DPO).
- [x] **Breach notification** commitment added (NDPC 72h; EU/UK/US authorities where applicable).
- [x] **EU/UK Art 27 representative** — wording added (appointment pending — **[COUNSEL]**).
- [x] **CPRA sensitive personal information** — login credentials disclosed + right to limit.
- [x] **PP-8 / PP-15 resolved** in draft (US paragraph finalized; export described in portable-format terms).
- [x] **ToS consumer carve-out** — mandatory EU/UK/Nigeria consumer rights preserved; AI-output labelling note added.
- [x] **Cookie Notice** — strictly-necessary basis stated; date updated to 2026-12-01.

Applied (code + published pages):
- [x] **Signup consent checkbox** (Terms + Privacy + Cookie links, required to submit) — implemented in `pages/signup.js`.
- [x] **Published pages regenerated** — `pages/privacy.js`, `pages/terms.js` (replaced the old generic stub), `pages/cookies.js` rebuilt from the updated drafts (no internal markers).

Still open (must complete before publishing/launch):
- [ ] **EU representative + UK representative** — checklist + mandate template: `eu-uk-representative.md`. [COUNSEL]
- [ ] **NDPA registration + DPO/DPCO + DPIA** — checklist: `nigeria-ndpa-registration.md`. [COUNSEL/OPS]
- [ ] **Breach-response runbook** — `breach-response.md`.
- [ ] **Processor DPAs + RoPA** — tracker: `processors-and-ropa.md` (execute DPAs, confirm regions).
- [ ] **Arbitration seat/rules** (JAMS vs Nigeria AMA 2023) — [COUNSEL].
- [ ] Confirm **Atlas cluster region**; add **provider privacy-policy links**; generate printable PDF.
- [ ] Publish at final URLs; delete internal preambles/`[[...]]` markers.
