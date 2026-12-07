> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# Launch Cutover Runbook

> Item 9 from the launch hardening list. Execute top to bottom; check boxes. Environment names follow `.env.example`.

## 0. Code gates

- [ ] PR #33 (audit hardening + sandbox containerization) reviewed and merged.
- [ ] CI green on main (`lint-and-test` job), full suite passing locally.
- [ ] `npm audit --omit=dev` = 0 (prod gate via `scripts/audit-ci.js`).

## 1. Legal gates

Decisions recorded 2026-10-18 (see `docs/legal/decisions-needed.md` for the full status list).

- [ ] Privacy Policy published at a public URL — remaining: PP-8 wording review, PP-11 cluster-tier confirmation, PP-15 export wording, provider policy links; generate the printable PDF (PP-6).
- [ ] Terms of Service published — entity/date/governing law applied; refund Option B; **counsel pass on ToS-8 (JAMS seat) and ToS-9 (Nigeria venue)** before publishing.
- [ ] Cookie notice published (or linked from privacy page). Optional: align "last modified" with the Nov 1 publication date.
- [ ] Signup flow shows "I agree to Terms & Privacy Policy" with links (frontend change).
- [ ] `SENTRY_DSN` is **not** set in prod until the privacy policy discloses crash diagnostics.

## 2. Core environment (Render → service → Environment)

- [ ] `NODE_ENV=production`
- [ ] `PORT` set; `FRONTEND_URL` = production frontend origin
- [ ] `MONGODB_URI` = prod URI (post-rotation)
- [ ] `JWT_SECRET` = fresh strong value
- [ ] `ADMIN_API_KEY` = fresh strong value (store it somewhere safe — it's the ban/unban key)
- [ ] Email provider configured (`EMAIL_*`)
- [ ] OAuth redirect URIs updated to production domains for Google/GitHub/Slack/Discord/Notion/Figma

## 3. Payment rails

- [ ] Flutterwave **sandbox proof completed first** (item 11): checkout → webhook → entitlement → refund-ish cancel path on test keys.
- [ ] `FLUTTERWAVE_SECRET_KEY` / `FLUTTERWAVE_PUBLIC_KEY` switched to live; `FLUTTERWAVE_WEBHOOK_HASH` set from dashboard.
- [ ] Paystack live keys + webhook URL registered.
- [ ] Stripe webhook endpoint + `STRIPE_WEBHOOK_SECRET` still valid if legacy webhooks remain enabled.
- [ ] One real small payment per enabled rail, then verify entitlement + cancellation stops future charges.

## 4. Execution infrastructure

- [ ] Docker available on the host (`docker info`).
- [ ] `SANDBOX_PROVISION_IMAGE=node:24` (or chosen image) and image pulled (`docker pull`).
- [ ] `TERMINAL_EXEC_MODE=container` (boot warning fires otherwise in prod).
- [ ] `TERMINAL_SSH_*` set if the terminal VPS is in scope.
- [ ] `DEPLOY_SSH_*` + `DEPLOY_DOMAIN` configured; deploy flow smoke-tested.
- [ ] Persistent disk mounted for uploads + `sandboxes/` (survives restarts).
- [ ] Redis: instance provisioned and `REDIS_URL` wired (item 10 — required for multi-instance rate limits/socket scaling; single-instance deploys can defer, verify current config first).

## 5. Data truths

- [ ] Backups: confirm your MongoDB Atlas cluster tier so the retention table's snapshot schedule (hourly 7d / daily 7d / weekly 4wk / monthly 12mo / yearly 1yr — M10+ only) is accurate; note any Render disk snapshot retention; finalize the numbers in the privacy policy (item 12).
- [ ] Stripe: decide disclosure vs decommission — trial-billing and legacy webhook routes are still mounted; either keep the Stripe sentence in the legal docs or remove those paths before publishing (item 12). Stripe dashboard: refund policy copy + customer metadata expectations.
- [ ] `scripts/backfill-retention.js` run against prod (populates `expiresAt` for legacy rows so TTL indexes reap them).

## 6. Smoke tests (prod, after cutover)

- [ ] `/api/health` 200.
- [ ] Signup → OTP email → login; Google sign-in callback.
- [ ] Create project; open editor; AI action completes.
- [ ] Bug-handoff provision spins a sandbox (`[docker]` logs, no host exec) and preview loads.
- [ ] Terminal opens in container mode.
- [ ] Export my data (`GET /api/profile/export`) returns JSON. (If PP-15 removes the endpoint, drop this step.)
- [ ] Delete test account; verify per-collection counts + integrations-kept note.
- [ ] Admin ban → locked out; unban → restored.
- [ ] Cancel subscription → period-end message; no further charges scheduled.

## 7. Rollback

- [ ] Keep previous Render deploy; env changes are revertible per-var.
- [ ] If a payment rail fails after cutover: set that rail's keys back to test mode or disable routing; do not silently downgrade users (entitlements persist via grace period).

## Post-launch watch (first 48h)

- [ ] Error rate + Sentry (if enabled) — no PII in events.
- [ ] Webhook deliveries all 200 at Stripe/Paystack/Flutterwave dashboards.
- [ ] Sandbox container start latency + disk usage on host.
