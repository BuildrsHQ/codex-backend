> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# Webhook ledger follow-ups (#88, #10)

Follow-up to the idempotency ledger (#88, shipped in #96) and the kind
classification (#9). Closes the two gaps the review listed: the ledger had no
real state machine (the `failed` state was declared and filtered on but never
written; `processed` was written unconditionally) and no atomic per-event
counters.

## State machine (`utils/webhookLedgerState.js`)

Legal moves, enforced by guarded writes in `utils/webhookIdempotency.js`:

```
received  -> processing, failed
processing -> processing, processed, received, failed
processed -> (none, terminal)
failed    -> processing, processed
```

- `processed` is terminal: effects that applied must not be resurrected by a
  late finisher or a duplicate writer. The duplicate path returns early before
  `apply` runs, and the `processed` mark is written with
  `{ status: 'processing' }` in the filter, so a row moved to `failed` or
  `received` in the meantime is not overwritten.
- `failed` is now actually written: once a row reaches `MAX_ATTEMPTS` (default
  8, `WEBHOOK_MAX_ATTEMPTS`), further deliveries park it in `failed` and return
  `{ applied: false, reason: 'exhausted' }` instead of applying again.
- `afterApplyError(attempts)` decides between `received` (retry allowed) and
  `failed` (parked), so the attempt cap is a single decision point.

## Atomic counters

`attempts`, `failureCount` and `duplicateCount` change only through a single
`$inc` in the same write that changes state:

- `attempts` — incremented on claim (create path sets 1; claim path `$inc`s).
- `failureCount` — `$inc`d alongside the `lastError` write on apply failure.
- `duplicateCount` — `$inc`d on the duplicate path via `findOneAndUpdate` with
  `{ new: true }`, so the returned value is the post-increment value.

No read-modify-write anywhere: concurrent deliveries of one reference cannot
clobber each other's counts.

## Not done here

- Real-Mongo CI: the ledger is still exercised through the in-memory model
  mock. A service container (or `mongodb-memory-server`) is needed to catch
  transactional/index behaviour the mock cannot model; tracked separately.
- The `exhausted` outcome returns 200 (provider stops retrying) — the routes
  spread `...outcome` into the response, so no route change was needed.
