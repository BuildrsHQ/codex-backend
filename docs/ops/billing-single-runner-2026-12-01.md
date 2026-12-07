> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# Billing cron: single runner across instances — 2026-12-01

Blocker #2 from [vps-status-2026-12-01](./vps-status-2026-12-01.md). Status: **verified**, covered by a test.

## The guarantee

`server.js` calls `BillingCron.start()` on every backend process, and each process
schedules its own `* * * * *` tick. Without coordination N instances would run N
charge passes per minute. The tick body is wrapped in

```js
withLeadership('billing-cron', 55000, async () => { /* charge pass */ })
```

(`utils/billingCron.js:37`), so with a shared Redis **exactly one instance charges
per minute**; the rest log `⏭️ Billing cron: another instance holds leadership,
skipping this run` and do nothing.

## Mechanism (`utils/redis.js:123`)

1. `SET leader:billing-cron <random-token> PX 55000 NX` — only the first caller
   per minute gets `OK`. TTL 55s sits just under the 60s interval so a crashed
   leader releases before the next tick, but a healthy tick never expires
   mid-run.
2. The wrapped function runs and returns its value.
3. `finally` releases the lock with a token-guarded Lua `GET`+`DEL`, so an
   instance that outlived its TTL cannot delete a successor's lock.

Second line of defence: each charge row is claimed atomically before processing
(see `BillingScheduler`), so even a double-entered pass does not double-charge a
customer.

## Fallbacks (deliberate, not bugs)

| Situation | Behaviour | Why |
|---|---|---|
| `REDIS_URL` unset | This instance is its own leader; every instance runs | Single-instance dev/self-host must keep charging |
| Redis `SET` throws | Fail open — the calling instance runs the pass | A Redis blip must not stop billing; the atomic per-charge claim still prevents double charges |

Consequence to be aware of: in the fail-open and no-Redis paths, multiple
instances can all run a pass in the same minute. That is safe for charges (row
claims) but it is not a strict single-runner guarantee — a Redis outage is the
only time it degrades.

## Verification

```bash
npx jest tests/billing-cron-single-runner.test.js
```

The test drives `BillingCron.start()`'s real scheduled callback with a shared
fake Redis and asserts:

- a held lock makes the second `withLeadership` caller return
  `{ skipped: true, leader: false }` without executing;
- the lock is released after the run, so the following minute proceeds;
- a Redis write error fails open (the pass still runs);
- two instances ticking concurrently call the Paystack charge pass **once** and
  emit the skip log — a normal tick still runs it.
