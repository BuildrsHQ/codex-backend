> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# Launch readiness — final report (2026-12-04)

Read-only review. No application code is changed by this report; it records what
was verified, what is still open, and the conditions for launch.

- **Subject:** `origin/main` at `5e2797c` (merge of PR #112).
- **Method:** code reading, the repository's canonical test command, the
  frontend production build, and GitHub Actions run history. No live Mongo,
  Redis, Docker, SSH, payment-provider or browser testing was available.
- **Verdict: conditional go.** The build, test and image gates are green, and
  the configuration gates are enforced at boot. Four conditions (§7) should be
  met before unrestricted public traffic.

## 1. Gate status

| Gate | Result | Evidence |
| --- | --- | --- |
| Enterprise CI at `5e2797c` | **pass** | run 47348776496: lint-and-test 22.x & 24.x, frontend build, audit, secret scan, syntax, gitleaks, docker smoke |
| Publish images at `5e2797c` | **pass** | run 47348776545: backend and frontend built, scanned, pushed as `sha-5e2797c` |
| Backend test suite (local) | **pass** | `npm run test:ci`: 226 of 230 suites passed (4 skipped), **2525 passed**, 16 skipped, 2541 total, 58.6 s |
| Frontend production build (local) | **pass** | `npm run build --prefix buildrs-frontend` with `NEXT_PUBLIC_*` set |

A note on history: the merge of PR #111 (`936727a`) failed Enterprise CI because
`tests/deploy-tenant-scope.test.js` still asserted the old claim filter. PR #112
updated that assertion; current `main` is green. Do not read the red run at
`936727a` as an open failure.

The local suite ran on Node **v26.13.1**; CI covers 22.x and 24.x, which are the
supported runtimes (`engines.node >= 22.22.2`). The local result is useful but
not a substitute for the matrix.

## 2. Production configuration gates

`utils/bootConfig.js` aborts startup on:

- `JWT_SECRET` missing or shorter than 32 characters, `MONGODB_URI` missing.
- In production: `SECRET_ENCRYPTION_KEY` (64 hex), `REDIS_URL`, and all five R2
  values (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
  `R2_BUCKET`, `R2_PUBLIC_URL`).
- `SECRET_ENCRYPTION_KEY` malformed; invalid boolean feature flags; out-of-range
  `MONGODB_MAX_POOL_SIZE`; invalid `MONGODB_TLS`.
- `FEATURE_DEPLOYMENTS=true` without `DEPLOY_SSH_HOST` or `RUNNER_URL`.
- In production, terminal/deploy SSH hosts without a pinned host-key
  fingerprint (or full host key).

It warns (does not abort) on missing `SENTRY_DSN`, `OTP_PEPPER`, `STUN_URL`,
`ADMIN_API_KEY`, a missing `FRONTEND_URL`, host-exec opt-ins, and a terminal
configuration that will fail closed because no VPS transport is set.

`.env.example` now documents the full production set the audit previously called
incomplete — `SENTRY_DSN`, `REDIS_URL`, `TERMINAL_SSH_*`,
`IDE_ALLOW_HOST_EXEC`, `SECRET_ENCRYPTION_KEY`, R2 — and
`docs/ops/launch-cutover.md` checks `/api/health`, which exists.

One policy conflict to settle before enabling Sentry: `launch-cutover.md:19`
says `SENTRY_DSN` must **not** be set in production until the privacy policy
discloses crash diagnostics. Boot only warns, so the decision is operational.

## 3. Security posture

- **Host-exec hard seal (validation path):** `utils/hostExecPolicy.js` allows
  host execution only when `NODE_ENV` is explicitly `development` or `test`; no
  env var re-enables it. `utils/autoValidator.js` reports a blocking
  `HOST_EXEC_FORBIDDEN` when the host is sealed, and production validation runs
  in the isolated Docker sandbox (`docs/ops/host-exec-seal-2026-12-01.md`,
  `docs/ops/validator-sandbox-2026-12-01.md`).
- **Residual host-exec surface:** `utils/sandboxExecutor.js:22` allows host
  execution whenever `SANDBOX_ALLOW_HOST_EXEC=true`, regardless of `NODE_ENV`.
  `bootConfig.js` warns about `IDE_ALLOW_HOST_EXEC` and
  `TERMINAL_ALLOW_HOST_EXEC` in production but does not refuse them, and does
  not inspect `SANDBOX_ALLOW_HOST_EXEC` at all. The comment above the function
  says it "must be explicitly refused in production"; the code does not do that.
  This is condition C1.
- CI secret scanning (pattern scan plus gitleaks) and the `npm audit` gate pass
  on `main`; `.env` is confirmed untracked.

## 4. Billing

- Three route stacks remain mounted (`/api/subscription`, `/api/paystack-billing`,
  `/api/flutterwave-billing`, plus `/api/v1/billing`). The deprecation middleware
  marks the legacy paths and can retire them with `LEGACY_BILLING_RETIRED=true`;
  the default is `false`, so legacy paths still serve.
- The callback exemption predicate is no longer narrow: it matches `webhook`,
  `verify` or `payment` segments anywhere in the path
  (`middleware/legacyBillingDeprecation.js`), so provider callbacks survive
  retirement. The audit's "too narrow predicate" entry is stale.
- **Paystack and Flutterwave `cancelSubscription` are still stubs** that return
  `{ status: 'cancelled' }` without calling the provider
  (`server/services/billing/adapters/{paystack,flutterwave}.js`). Refunds and
  disputes remain an explicit visible no-op in
  `server/services/billing/entitlementService.js:314`. These are product/legal
  decisions, not defects to be fixed silently (condition C3).
- Pricing is consistent: `docs/regionalPricing.json` and
  `buildrs-frontend/lib/plans.js` both carry 192 / 576 / 384 / 1152 for
  yearly Pro, Pro+, Team Standard and Team Premium against 20 / 60 / 40 / 120
  monthly — a 20% annual discount on every tier. The audit's yearly-multiple
  mismatch is stale.

## 5. Reliability and DR

- **No proven restore path.** `docs/ops/backups-dr.md` lists OVH host snapshot,
  R2 object versioning and an Atlas restore-to-temporary-cluster test; every
  checkbox is still open. Managed backups may exist, but nothing in the repo
  proves a restore works. This is condition C2.
- Compute preflight now reserves atomically
  (`reserveComputeHours`, `reservedHours`, release path in
  `middleware/tierEnforcement.js` / `utils/creditPoolService.js`), so the audit's
  "read-before-start" P0 entry is stale.
- **Agent cancel is process-local.** A cancel on another instance marks the
  execution cancelled and ignores late callbacks, but the worker keeps running
  until it exits on its own. Documented in `docs/audit/AUDIT-REMAINING.md`; not
  a launch blocker for a single-instance deployment.
- Redis-backed sessions, rate limits, terminal buffers and cron leadership are
  implemented; run stores and collaboration remain process-local, so the
  single-instance assumption still applies outside those paths.

## 6. Audit entries re-checked and now stale

Verified in current code and therefore not launch risks:

| Audit entry | Current state |
| --- | --- |
| OTP deletes before send | `routes/otp.js:147,383` delete older codes *after* the new document is created; resend path included |
| Yearly pricing mismatch | consistent across backend config and frontend catalog (§4) |
| Legacy callback predicate too narrow | `webhook\|verify\|payment` predicate (§4) |
| Launch checklist health path | `/api/health` (§2) |
| `.env.example` inventory incomplete | documented (§2) |
| Compute preflight read-before-start | atomic reservation (§5) |

## 7. Conditions before launch

1. **C1 — seal `SANDBOX_ALLOW_HOST_EXEC` in production.** Make
   `hostExecAllowed()` require `NODE_ENV` to be `development`/`test`, or make
   `bootConfig` refuse the flag in production, with a test. Until then a single
   production env var can run submitted code on the application host.
2. **C2 — prove restores.** Take the OVH snapshot, enable R2 object versioning,
   and run one Atlas restore to a temporary cluster (then delete it). Record the
   dates in `backups-dr.md`.
3. **C3 — settle billing semantics.** Decide refund/chargeback/cancellation
   behavior on Paystack and Flutterwave and either implement the adapters or
   hide the cancellation affordance for those rails. Keep legacy retirement
   (`LEGACY_BILLING_RETIRED`) off until callback traffic is clean.
4. **C4 — production parity smoke.** Confirm every fatal `bootConfig` value is
   set in Coolify (JWT, secret-encryption key, Redis, five R2 values, SSH
   fingerprints), then check `/api/health`, one sign-in, one project import and
   one deployment path on the deployed origin after release.

## 8. Not verified here

No live Mongo/Redis/Docker/SSH, no payment-provider webhooks, no load or soak
test, no browser end-to-end run, and no restore drill. Green CI proves the code
builds and the suite passes; it does not prove the production topology works.
Items in §7 are exactly the gaps that require live infrastructure or a product
decision.

## Appendix — commands used

```bash
git log --oneline -8 origin/main
gh run list --branch main --limit 6
npm run test:ci            # NODE_ENV=test, test JWT_SECRET, local Mongo URI
npm run build --prefix buildrs-frontend
```
