> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# Frontend console issues — 2026-12-01 (buildrshq.dev on VPS)

Two distinct issues in the reported console output. Everything else pasted is the **same CORP error repeated** across pages (the `# editor`, `# billing`, `# dashboard`, … prefixes are just page labels).

## 1. Cross-Origin-Resource-Policy blocks (the repeated error) — PRIMARY
Message: `The resource at "https://buildrshq-proxy.dejoymene.workers.dev/profiles/..." was blocked due to its Cross-Origin-Resource-Policy header (or lack thereof).`

- Cause: the app serves `Cross-Origin-Embedder-Policy: require-corp` (COOP/COEP set in `buildrs-frontend/next.config.js` and `server/services/securityHeaders.js`). Under `require-corp`, every cross-origin subresource must send `Cross-Origin-Resource-Policy` (or be CORS-enabled).
- Affected: profile pictures on Cloudflare R2 via the `buildrshq-proxy` Worker (confirmed: response has `content-type: image/png` but **no** `cross-origin-resource-policy`), and the `ui-avatars.com` fallback (third party, no CORP).
- Fix A (R2): edit the **`buildrshq-proxy` Worker** response headers → `Cross-Origin-Resource-Policy: cross-origin` (+ `Access-Control-Allow-Origin: *`). `*.workers.dev` is not in the `buildrshq.dev` zone, so Transform Rules don't apply — it must be the Worker code.
- Fix B (ui-avatars): replace the external fallback with a same-origin initials avatar (inline SVG data-URI) in `buildrs-frontend/lib/utils.js`, `pages/settings.js`, `pages/messaging.js`. Code PR.

## 2. Roboto Mono font warning — SECONDARY, harmless
Message: `downloadable font: glyf: empty gid 1 used as component in glyph 225 (font-family: "Roboto Mono" ...) source: /_next/static/media/739c2d8941231bb4-s.p.woff2`

- Cause: the subsetted Roboto Mono `.woff2` has an empty referenced glyph component. It's the font being same-origin (`/_next/static/...`) so it is **not** a CORP issue.
- Impact: cosmetic/benign; text still renders. Not a security or functional error.
- Fix (optional): swap to a fuller Roboto Mono build / different mono font, or ignore.

## Actions
- [ ] You: add the CORP header to the `buildrshq-proxy` Worker (Fix A).
- [ ] Me (on go): same-origin avatar fallback PR (Fix B) + merge + redeploy.
- [ ] Optional: font swap (ignore otherwise).
