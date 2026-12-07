# Billing & payments — flow and gaps

Living document (updated 2026-12-07). Supersedes the point-in-time payment
reports; those are kept with an `ARCHIVED` banner. Code of record:
`server/routes/billing.js`, `routes/paystack-billing.js`,
`routes/flutterwave-billing.js`, `routes/subscription.js`,
`server/services/billing/*`, `utils/*Scheduler.js`, `utils/paymentLedger.js`,
`utils/webhookIdempotency.js`, `utils/billingCron.js`.

## 1. Providers and current modes (production)

| Provider | Key mode | Rail |
|---|---|---|
| **Paystack** | `sk_live_…` / `pk_live_…` — **LIVE** | Canonical + legacy handlers |
| **Flutterwave** | secret **LIVE** (`FLWSECK-…`), **public TEST** (`FLWPUBK_TEST…`) | Canonical + legacy handlers |
| **Stripe** | `sk_test_…` / `pk_test_…` — **TEST** | No Stripe adapter/routes/scheduler in code (only webhook classification) — effectively unused |

> **P0:** Flutterwave has a live secret but a test public key — client checkout and
> server verification disagree. Either supply the matching live public key or
> disable Flutterwave until both are live.

## 2. Route stacks

- **Canonical:** `/api/v1/billing`
  - `GET /providers`, `POST /checkout`, `POST /webhook/:provider` (raw body, signature-verified),
    `GET /entitlement`, `POST /cancel`.
  - Aliases front the existing handlers: `/api/v1/billing/subscription`,
    `/api/v1/billing/paystack`, `/api/v1/billing/flutterwave`.
- **Legacy prefixes** (wrapped by `middleware/legacyBillingDeprecation.js`):
  `/api/subscription`, `/api/paystack-billing`, `/api/flutterwave-billing`.
  - Always adds `Deprecation: true`, `Link: </api/v1/billing>; rel="successor-version"`, `Warning: 299`.
  - Provider callbacks (any path containing `webhook`, `verify`, or `payment`) are **exempt**.
  - `LEGACY_BILLING_RETIRED=true` returns **410 Gone** for non-callback legacy paths
    (`code: LEGACY_BILLING_RETIRED`, `successor: /api/v1/billing`); callbacks keep working.
  - The flag does **not** disable a provider or the schedulers; it only retires old URLs.

## 3. Data model (canonical vs mirror)

- **Entitlement** — the app reads entitlements only via `GET /api/v1/billing/entitlement`
  (`entitlementService`). Canonical source of truth for plan/status/period.
- **Subscription** — legacy record; kept mirrored for older code paths.
- **Payment / ledger** (`utils/paymentLedger.js`) — money received, refunds; written
  from webhooks even when entitlement application later rejects (never fatal).
- **BillingSchedule** — legacy recurring charges (first/second/recurring).
- **WebhookEvent** — idempotency ledger (state machine, see §5).

## 4. Flows

### 4.1 Checkout (canonical)
`POST /api/v1/billing/checkout { plan, interval, currency|country, provider? }`
→ `routeProvider()` picks the rail (or honours `provider`) → **server-side pricing**
(`resolvePrice` from `docs/regionalPricing.json`; client amounts are never trusted)
→ yearly = monthly × `annual_multiple` → `adapter.createCheckout()` → provider
redirect. Success/cancel URLs are server-fixed (no client open redirect).

### 4.2 Webhook → entitlement
Provider → `POST /api/v1/billing/webhook/:provider` (raw body captured for signature)
→ adapter verifies signature → `paymentLedger.recordFromWebhook()` (**ledger first**, never fatal)
→ `entitlementService.applyWebhookEvent()`:
- idempotent via `processWebhookOnce` / `WebhookEvent` (eventId = `eventType:reference`),
- updates Entitlement and mirrors Subscription,
- unmapped events (refunds/disputes/misc) are a **visible no-op** (200, `applied:false`).
Replays/unmapped types answer 200 with current state (providers retry non-2xx).

### 4.3 Legacy rails
`/api/paystack-billing/{initialize,verify,webhook,status,cancel}` and
`/api/flutterwave-billing/{initialize,verify,webhook,status,cancel}` — same handlers,
deprecated (see §2). `/api/subscription/*` holds older subscription/entitlement endpoints.

### 4.4 Recurring charges
`billingCron` (every minute) → `withLeadership('billing-cron', …)` →
**Paystack** scheduler + **Flutterwave** scheduler `processScheduledCharges()` →
provider charge → ledger/webhook → entitlement. First card charge is scheduled after
the 14-day trial (`firstChargeSchedule`); trial reminders/expiry run in the same tick.

### 4.5 Cancellation
`POST /api/v1/billing/cancel` → `entitlementService.markCancelled({ atPeriodEnd:true })`
and `adapter.cancelSubscription()`. Cancellation is **always period-end**; immediate
revocation is reserved for abuse/refunds. Adapters report whether the **provider** was
actually revoked: Paystack disables via `/subscription/disable` only when a subscription
code + email token are stored (`providerRevoked:true`), otherwise `providerRevoked:false`
with a note; Flutterwave has no API (also `false`). The response surfaces
`providerRevoked`/`providerNote` — no silent success.

## 5. Idempotency & locking

- **WebhookEvent** (`utils/webhookIdempotency.js`): `received → processing → processed`
  (terminal) / `failed`, with guarded atomic claims, stale replay, and an attempt cap.
  A crash after claim leaves `processing`; a retry reclaims once stale.
- **Leadership** (`utils/redis.js`): Redis `SET NX PX` + token-guarded release, now with
  `failClosed` for money paths and lease renewal (PR #124). Non-money callers stay fail-open.
- **Deploy/self-heal locks** are unrelated to billing; see deployment docs.
- Notification dedupe uses a unique partial index on `(userId, dedupeKey)`.

## 6. Gaps (prioritised)

### P0 — money / correctness
1. **Flutterwave public key is TEST while secret is LIVE** → checkout mismatch.
2. **Stripe keys are TEST**; no Stripe flow exists — remove/ignore and don't advertise it.
3. **Provider revocation is limited** — Paystack is revoked only with a stored
   subscription code + email token; Flutterwave has no API. Local period-end cancellation
   always applies; the API surfaces `providerRevoked:false` instead of faking success.
4. **Refunds/disputes** are a visible no-op in `entitlementService` (ledger records them,
   entitlement policy does not). Terms (nonrefundable/immediate) disagree with current
   period-end/no-refund behaviour — product/legal decision.
5. **Recurring (gated):** webhooks capture the Paystack reusable authorization; with
   `BILLING_RECURRING_ENABLED=true` a recurring `BillingSchedule` is created (default
   off). Flutterwave recurring still needs plan mandates.

### P1
6. ~~Scheduler claims are not provider-scoped~~ — **fixed**: atomic claims now include the provider.
7. **Multi-rail checkout can orphan an Entitlement** if the entitlement write fails
   (no reconciliation).
8. **Duplicate checkout sessions / retries** are not fully handled on Paystack.
9. **Grace period** (`gracePeriodEndsAt`, `failedPayments`) is defined but unused.
10. **Legacy webhook dedupe is not shared** with canonical `WebhookEvent` idempotency.
11. **Yearly pricing inconsistency** (`annual_multiple`, Flutterwave `/initialize`
    ignoring interval, frontend plan table).
12. **`FRONTEND_URL` fallback to localhost** in some rails; guard or fail fast.
13. **Entitlement signing secret** falls back to `JWT_SECRET` — use a dedicated secret.
14. **No Mongo transactions** across entitlement + subscription + ledger; ledger is
    best-effort. Use transactions/outbox for money state.

### P2 — ops
15. `LEGACY_BILLING_RETIRED` is off; retire only after 30 consecutive days with zero
    non-callback legacy hits (runbook).
16. Runbook log wording: the middleware logs `route=<middleware label>` (e.g.
    “legacy subscription API”), not the matched route.
17. Refuse provider **test keys in production** at boot (fail or hard-gate the rail).
18. Add a provider/mode health check to `bootConfig` (Paystack live, Flutterwave pair,
    Stripe unused).

## 7. Enabling / retiring (quick reference)

- **Retire legacy URLs:** watch `[legacy-billing]` logs for non-callback hits; after 30
  clean days set `LEGACY_BILLING_RETIRED=true`, redeploy, verify a legacy path → 410 and
  a callback → normal. Roll back with `false`.
- **Provider mode guard:** ensure `FLUTTERWAVE_PUBLIC_KEY` matches the live secret; do not
  enable Flutterwave until both are live.
- **Billing cron:** single leader via Redis; fail-closed for money (PR #124). One instance
  charges per minute; the rest skip.
