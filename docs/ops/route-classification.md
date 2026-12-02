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

## Socket.IO surfaces

A flag that only hides HTTP routes leaves the socket protocol as a side door, so the gated surfaces are refused at the socket layer too, with the same fail-closed rule (only the literal `"true"` enables).

| Surface | Gate |
|---|---|
| `/rooms` namespace (ephemeral debug rooms = handoff/preview) | `socketNamespaceGate('FEATURE_SANDBOX_PREVIEWS')` on `ns.use` **before** auth; handshake fails with `Not found` + `{ code: 'NOT_FOUND', status: 404 }` |
| `/collab` → `room:join` for `sandbox:<key>` rooms | `sandboxPreviewRoomsAllowed()`; the namespace itself stays open because it also carries presence, cursors, terminals and agent progress |

Not gated (must keep working): `/agent`, `/terminal`, `/collab` core events, `/notifications`, `/messaging`, `/meeting`, `/support`, `/admin`.

## Webhook classification

Payment provider callbacks must never be gated (they are the provider's entry point), but the idempotency ledger now classifies every delivery (`utils/webhookClassification.js`):

| Kind | Examples |
|---|---|
| `payment.succeeded` | `charge.success`, `charge.completed`, `checkout.session.completed` |
| `payment.failed` | `charge.failed`, `invoice.payment_failed` |
| `subscription.activated` / `.updated` / `.cancelled` | `subscription.create`, `customer.subscription.updated`, `subscription.disable` |
| `transfer.paid` / `transfer.failed` | `transfer.success`, `transfer.failed` |
| `refund.processed` | `refund.processed`, `charge.refunded` |
| `chargeback.opened` | `charge.dispute.created` |
| `unknown` | anything the platform does not handle — **recorded, not dropped** |

Classification is descriptive only: the route still decides what to apply. Its purpose is that a delivery is readable without provider-specific strings, and an unhandled event type shows up on the ledger as `unknown` instead of vanishing.
