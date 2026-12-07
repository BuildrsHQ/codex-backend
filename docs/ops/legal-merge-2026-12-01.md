> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# Legal pages on `main` — 2026-12-01

Blocker #5 in `vps-status-2026-12-01.md` ("cherry-pick 5 legal commits onto main")
was already satisfied upstream: PR #89 (`legal/onto-main`) was merged into
`origin/main` as `cadfa10`, and all five commits are ancestors of it.

| Commit | What it moves |
|---|---|
| `82dedee` | multi-jurisdiction legal review, accuracy fixes, signup consent checkbox |
| `d9d86e4` | updated privacy / terms / cookies pages |
| `d55c776` | `docs/legal/*` source-of-truth plus ops runbooks |
| `66c8595` | budget/hosting doc and DPA / RoPA checklist |
| `be33f31` | hosting-remaining figure correction |

No cherry-pick was needed. The only outstanding piece was local state: the local
`main` branch still pointed at `3eb5533` (pre-#84, before the legal merge), so a
deploy driven from local `main` would have shipped without the legal pages. It
was fast-forwarded to `origin/main` — a no-rewrite move, since `main` was an
ancestor of `origin/main`.

## Verify

```bash
for c in 82dedee d9d86e4 d55c776 66c8595 be33f31; do
  git merge-base --is-ancestor "$c" origin/main && echo "$c on main"
done
git show main:buildrs-frontend/pages/signup.js | grep -i consent
git ls-tree --name-only main:docs/legal
```

## Cutover

Nothing legal-related remains before the DNS cutover. Deploy `main`
(= `origin/main` = `cadfa10`) and verify `/healthz`, `/readyz`, frontend `/`,
`/privacy`, `/terms` and `/cookies`.
