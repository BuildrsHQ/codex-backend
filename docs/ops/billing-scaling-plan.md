# Billing scaling plan

Planning doc (2026-12-07). Current flow/gaps: `docs/ops/billing-flow.md`.
This is the target design for growth, not shipped behaviour.

## Guiding principles
- Money writes are **transactional or event-sourced** (no partial entitlement/ledger).
- Provider webhooks are fast, verified, idempotent, and **queued**; heavy work is off the request path.
- One canonical write path; legacy URL stacks retired.
- Provider capabilities (recurring/refund/dispute) are explicit, with test/live mode guards.

## Stage 0 — harden the core (before growth)
1. **Transactions/outbox** for checkout→entitlement→subscription and webhook→ledger→entitlement.
2. **Provider-mode guard** at boot (refuse test keys in prod) and **provider-scoped scheduler claims**.
3. **Real recurring**: provider mandate (authorization code / plan) or a recurring `BillingSchedule`; not a one-time payment pretending to recur.
4. **Retire legacy prefixes** (`LEGACY_BILLING_RETIRED`) after 30 clean days; single write path.
5. **Reconciliation job**: provider ↔ ledger ↔ entitlement drift report.

## Stage 1 — event-driven billing (100s–1k subscriptions)
- Webhook → **durable queue** (BullMQ/Redis Streams or SQS) → idempotent consumers; retries + DLQ; fast 200.
- **Outbox pattern**: DB change emits an outbox row consumed by the queue.
- **Append-only ledger** (double-entry); Entitlement becomes a projection/read model with caching.
- Checkout **idempotency key** (user+plan+interval+window) to stop duplicate sessions.
- Metrics/alerts: charge success %, webhook lag, entitlement drift, failed payments, MRR.

## Stage 2 — separate billing service (1k–10k)
- Split a **billing worker/service** consuming the queue; API stays stateless.
- **Durable scheduler** (sharded by provider/user) with backoff/jitter + dunning/grace state machine.
- Provider **capability matrix + routing** (NGN→Paystack, USD→Flutterwave/global; refund/dispute support flags).
- Data: index/archive `Payment`/`WebhookEvent`, retention, audit log for every money mutation.
- Load/soak tests on webhooks + scheduler.

## Stage 3 — finance-grade (10k+)
- Invoicing/VAT/tax, proration, coupons, dunning, chargeback workflows.
- Data warehouse + reconciliation reporting; anomaly detection.
- Consider **buying** the recurring/tax/dunning layer (Stripe Billing, Paddle, Chargebee, Lago) and keep PSPs for regional acquiring.

## Build vs buy
- 1–2 rails + simple monthly/yearly → build on the plan above.
- Proration/tax/dunning/invoices/multi-currency → strongly consider a billing engine (Lago self-host, Stripe Billing, Paddle).

## Anti-patterns
- Per-instance cron without durable atomic claims.
- One-time payments pretending to be subscriptions.
- Money state across 3 models without transactions/outbox.
- Multiple legacy write paths reachable.
- Test keys/rails reachable in production.
