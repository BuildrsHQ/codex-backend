# Route classification — deploy/preview vs execution (P0-4)

Server-side gates live in `middleware/featureGate.js`. Only the literal `"true"` enables a flag; anything else (unset/false) returns **404**.

## Deploy routes — gated by `FEATURE_DEPLOYMENTS`
Mounted `/api/deployments` (`routes/deployments.js`):
- `GET /` (list)
- `GET /:id`
- `POST /` (create/deploy)
- `POST /:id/rollback`
- `POST /:id/promote`
- `PATCH /:id/domains`
- `PATCH /:id/scaling`
- `PATCH /:id/env`
- `POST /:id/heal`
- `DELETE /:id`

## Preview / handoff routes — gated by `FEATURE_SANDBOX_PREVIEWS`
- `routes/sandbox.js`: `GET /preview/:key`, `GET /preview/:key/*` (public preview serving). Mounted at `/api/sandbox`.
- `routes/debug-handoff.js` (mounted at `/api/collaboration`): `/handoff`, `/handoff/:id/resolve`, `/handoff/:id/provision`, `/handoff/:id/sandbox`, `/handoff/:id/invite`, `/handoff/from-chat`, `/sandbox/:sandboxKey`.

## Execution routes — NOT gated (must keep working)
- `/api/terminal` — terminals
- `/api/ide` — IDE run
- `/api/v1/agent`, `/api/agent-confirmation` — agent runs
- `/api/v1/specs` — spec verification
- `/api/sandbox/start` — sandbox execution start (not a public preview)
- `/api/lsp`, `/api/git`, `/api/debug` — tooling

## Enforcement points (server.js)
- `app.use('/api/deployments', checkTrialStatus, requireDeployments, deploymentRoutes)`
- `app.use('/api/collaboration', requirePreviews, debugHandoffRoutes)`
- `app.use('/api/sandbox', gateSandboxPreviewPaths, sandboxRoutes)` — only `/preview*` is gated; `/start` passes
