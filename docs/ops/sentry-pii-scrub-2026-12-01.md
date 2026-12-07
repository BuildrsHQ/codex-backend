> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# Sentry PII scrub — 2026-12-01

Blocker #7 of `vps-status-2026-12-01.md` ("Sentry PII scrub (item 6): beforeSend
backend+frontend"). The published privacy policy already promises that crash
diagnostics never carry request bodies, query strings, code, messages, emails or
payment details (`docs/legal/privacy-policy.md`), and `docs/legal/compliance-review.md`
records the same control — the code did not match the promise.

## What was wrong

Backend (`server.js`):

- `sendDefaultPii: true` — asked Sentry to attach the client IP, cookies and
  request identity by default.
- `beforeSend` stripped the query string from `request.url` and nothing else:
  bodies, cookies, headers, `user.email`, breadcrumbs, exception text and
  `extra` all went out untouched.
- No `beforeBreadcrumb` hook, so fetch/navigation breadcrumbs kept full URLs
  (reset tokens, invite codes) and request bodies.

Frontend: the only Sentry client lived in `buildrs-frontend/_app.js` at the
package root. Next only loads `pages/_app.js`, so **that file is never bundled
and the browser SDK was not initialized at all** — scrubbing it alone would have
been a no-op. `pages/_app.js` now holds the DSN-gated init, and the dead
root-level `buildrs-frontend/_app.js` was deleted so it cannot be mistaken for
the entry point again.

Second backend client: `utils/sentry.js` also called `Sentry.init()` with no
`beforeSend`. It is not required anywhere today, but a second `init()` replaces
the client options wholesale, so enabling it later would have silently removed
the scrub. It now uses the same hooks.

## Scrub rules (`utils/sentryPii.js`, mirrored in `buildrs-frontend/lib/sentryPii.js`)

| Area | Transformed |
|---|---|
| `request` | `data`, `cookies`, `query_string`, `env` deleted; URL/login/transaction query strings and fragments stripped |
| `request.headers` | `authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`, `x-csrf-token`, `x-forwarded-for`, `x-real-ip`, `cf-connecting-ip`, `forwarded`, `via` → `[redacted]`; other headers kept |
| `user` | reduced to `{ id }` only — no email, username, name or `ip_address`; dropped entirely without an id |
| free text (`message`, exception values, `logentry`, fingerprint, breadcrumb messages) | emails → `[redacted-email]`, JWTs → `[redacted-jwt]`, `Bearer`/`Basic`/`Token` credentials → `[redacted]`, Stripe-style, GitHub and AWS key shapes → `[redacted-key]`, `password=/token=/code=…` values → `[redacted]` |
| `extra`, `contexts`, `tags` | recursive string redaction; a sensitive-looking key (`password`, `token`, `secret`, `auth`, `cookie`, `session`, `otp`, `credential`, …) is dropped whole |
| breadcrumbs | `data.body` / `data.request_body` deleted; `url`, `from`, `to` query strings stripped |

`sandbox`, `debug_meta` and stack frames are untouched — file paths and frames are
needed to fix the bug and carry no user content.

## Verification

- `tests/sentry-pii.test.js` (12 tests): URL/body/cookie/header scrubbing, user
  reduction, text redaction, breadcrumb scrubbing, no mutation of the input
  event, null-safety, plus source assertions that every `Sentry.init()` in
  `server.js` and `utils/sentry.js` wires `beforeSend`/`beforeBreadcrumb` and
  never sets `sendDefaultPii: true`, and that `pages/_app.js` — the entry Next
  actually loads — is the one wired up.
- `tests/server.test.js` still green against the real app (Sentry stays
  DSN-gated, so no traffic is produced in tests).
- `npm run build --prefix buildrs-frontend` compiles with the new module.

## Still open

- Frontend Sentry is inert in production: `NEXT_PUBLIC_SENTRY_DSN` is not passed
  as a Docker build arg, so published frontend images contain no DSN. The scrub
  is in place for when it is set.
- `Sentry.Handlers.requestHandler()` / `.errorHandler()` are guarded but that
  API was removed in `@sentry/node` v8; the guards log a warning and skip. Not
  required for PII safety (the integrations capture instead) but worth cleaning
  up in a later pass.
