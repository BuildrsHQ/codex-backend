> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# PR Review & Merge Record — 2026-12-01

Scope: strict review gate for PRs #87, #85, #86 (merge only if all conditions passed). #88/#81/#82 untouched.
Rules held: no force-push, no admin override, no branch-protection bypass, no direct push to main, no server/Coolify/DNS changes, no deploys, no secret reads. Merge method: merge commit (matches recent #84/#72).

## Final result
| PR | Review | CI (head SHA) | Merged | Issues |
|---|---|---|---|---|
| #87 | PASS | `f8049d9`: build-backend ✅ · build-frontend ✅ · docker-smoke ✅ · lint 22.x ✅ · lint 24.x ✅ · security-scan ✅ | **YES — merge commit `d95b177`** | none |
| #85 | FAIL | `c2c7798`: lint 22.x ❌ · lint 24.x ❌ (builds/docker-smoke/security-scan ✅) | NO | `VALIDATOR_ALLOW_HOST_EXEC=true` (env) bypasses fail-closed **in production**, and `NODE_ENV!==production` allows it → env/NODE_ENV can bypass. `autoValidator` returns `{skipped:true}` not a clear error surfaced by every caller. |
| #86 | FAIL | `013bc7d`: lint 22.x ❌ · lint 24.x ❌ (builds/docker-smoke/security-scan ✅) | NO | Gate is HTTP-only: **Socket.IO namespaces not gated/checked**; **webhooks not classified** in `route-classification.md`. HTTP + `/preview*` gated (404 before auth); execution routes ungated with tests. |

## Post-merge main CI
`d95b177` — Enterprise CI Pipeline run `46557640442`: `lint-and-test (22.x)` ✅, `lint-and-test (24.x)` ✅, `docker-smoke` ✅, `security-scan` ✅. (Separate “Publish images” workflow not separately verified.)

## Follow-ups
- **#85:** remove env-var/NODE_ENV bypass (production must hard-refuse); have each `autoValidator` caller surface a clear error; rebase on `main`.
- **#86:** gate/verify Socket.IO preview/handoff namespaces; classify webhooks (and sockets) in the doc; rebase on `main`.
- **#88:** pending review fixes (ledger kind/state machine, atomic per-event counters, real-Mongo CI with digest-pinned Mongo service).
- Item 5 (AiSpend) not started.

## PR/branch state at record time
- `main` tip: `d95b177` (includes #87).
- Open: #85 (fix/p0-5-seal-host-exec), #86 (feat/p0-4-feature-flag-404), #88 (feat/webhook-idempotency), #81, #82.
- Merged this session earlier: #84 (infra/dockerfiles, `6355d7d`), #87 (`d95b177`).
