> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# VPS Status & Blocker Plan — 2026-12-01

## Merge state (main @ 1d67fef)
- MERGED: #84 (infra: Dockerfiles/health/GHCR/host-baseline), #87 (CI test reconcile), #85 (P0‑5 host‑exec gate), #86 (P0‑4 flag 404), #88 (webhook idempotency ledger).
- CLOSED: #82. OPEN (conflicting + CI red, stale): #81 — close/rebuild, don't merge.

## Caveat on merged security PRs
Merged versions are the last-pushed ones, i.e. **without** the later review fixes:
- #85: prod still allow-lists an env opt‑in (`VALIDATOR_ALLOW_HOST_EXEC=true`) / NODE_ENV bypass; `autoValidator` returns `{skipped}` not a surfaced error.
- #86: HTTP routes gated; **Socket.IO namespaces not gated**, webhooks unclassified.
- #88: ledger key `(provider, reference)` (no `kind`/state machine); no atomic per-event counters; no real‑Mongo CI.

## Blockers, easiest → hardest
| Rank | Item | Effort | Notes |
|---|---|---|---|
| 1 | TURN/Metered report (doc) | zero | managed TURN already in env |
| 2 | Billing single‑runner verify | low | `withLeadership('billing-cron')` Redis lock exists; verify + test/doc |
| 3 | Render leftover cleanup | low | remove `onrender.com` in `server.js` `/api/docs`, `lib/utils.js`, `figma-helper/*` (replaces #81) |
| 4 | Body limits ~1MB + 413 (item 7) | low | express.json limit + per-route overrides + clean 413 |
| 5 | Legal PR (item 9) | medium | cherry-pick 5 legal commits onto main (pages/signup/docs) |
| 6 | #81 triage | quick | close as superseded by #3 |
| 7 | Sentry PII scrub (item 6) | medium | beforeSend backend+frontend |
| 8 | #85 follow‑up | medium | hard seal (no env bypass), surface errors |
| 9 | #86 follow‑up | medium | Socket.IO namespaces + webhook classification |
| 10 | #88 follow‑ups | high | ledger kind/state machine, atomic counters, real‑Mongo CI |
| 11 | R2‑only uploads, Yjs auth/CSP | medium | addendum |
| 12 | AiSpend (item 5) | large | new collection + real‑Mongo tests |
| 13 | Backups/DR, monitoring, DNS cutover | ops/external | not code |

## VPS (read-only verified)
- OVH Sydney, Ubuntu 24.04.5, 4 vCPU / 7.6 GB / 72 GB (18G used), 2 GB swap.
- Containers: Coolify stack (6) + prod backend + prod frontend + prod redis. No staging, no local Mongo.
- External ports (UFW): 22/80/443 only; 8000 tailnet‑only; 6001/6002/8080 firewalled.
- Apps: buildrs-backend → api.buildrshq.dev ; buildrs-frontend → buildrshq.dev ; both healthy.
- DNS: NOT cut over (apex → 216.24.57.16/18; api → 62.238.115.127). Render/old hosts still serving.

## Deploy plan
- Deploy prod apps from `main` (picks up #84/#85/#86/#87/#88). Note: `main` does not yet include the legal-page updates (item 9) — those will be moved in next, before cutover.
- After each move to `main`, redeploy and verify `/healthz`,`/readyz`, frontend `/`.
