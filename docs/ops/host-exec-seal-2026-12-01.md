> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# Host-exec hard seal — 2026-12-01

Blocker #8 of `vps-status-2026-12-01.md` ("#85 follow-up: hard seal (no env
bypass), surface errors"). `docs/ops/review-merge-2026-12-01.md` recorded #85 as
a FAIL for two reasons, and both are fixed here.

## What was wrong

`utils/hostExecPolicy.js` decided whether project code may run on the backend
host like this:

```js
const explicitlyAllowed = allowedEnvNames(context).some((name) => process.env[name] === 'true');
if (explicitlyAllowed) return true;
return !isProduction();          // isProduction() === (NODE_ENV === 'production')
```

Two bypasses:

1. **Env opt-in in production.** `VALIDATOR_ALLOW_HOST_EXEC=true` (or
   `IDE_/TERMINAL_/SANDBOX_/SPEC_ALLOW_HOST_EXEC`, or a per-call `allowEnv`)
   returned `true` inside production — the exact thing the gate was supposed to
   forbid.
2. **`NODE_ENV` bypass.** The fallback was `!== 'production'`, so an unset,
   misspelled or unexpected `NODE_ENV` (`prod`, `staging`, empty string) allowed
   host execution. Dropping a single env var disabled the seal.

And `autoValidator.validate()` answered a sealed host with
`{ success: false, skipped: true, errors: [] }`. Callers that branch on
`errors.length` — which is all three of them — read that as "nothing wrong" and
went on to approve the change, redeploy, or clear prior validation errors.

## What changed

`utils/hostExecPolicy.js`:

- Host execution is allowed **only** when `NODE_ENV` is explicitly `development`
  or `test` (trimmed, case-insensitive). Everything else — `production`,
  `staging`, `ci`, `prod`, empty, unset — is sealed.
- All opt-in env vars are gone, including the `allowEnv` per-call escape hatch.
  There is no override.
- The thrown error still carries `code: 'HOST_EXEC_FORBIDDEN'` and now names the
  observed `NODE_ENV` and points at the isolated sandbox / VPS runner instead of
  suggesting an env var.

`utils/autoValidator.js`:

```js
{ success: false, error: 'HOST_EXEC_FORBIDDEN', commandsRun: [],
  errors: [{ code: 'HOST_EXEC_FORBIDDEN', severity: 'error', message: … }],
  summary: 'Validation unavailable: … No commands were run.' }
```

No `skipped` flag: a sealed host is a failure with a code, and the error is in
`errors` so any caller inspecting it sees a blocking problem.

> Update (same day): that refusal blocked every production approval, so
> production validation now runs the same commands in the isolated Docker
> sandbox — see `validator-sandbox-2026-12-01.md`. `HOST_EXEC_FORBIDDEN` is the
> fallback for when no sandbox is available.

Callers, each surfacing it rather than swallowing it:

| Caller | Behaviour on `HOST_EXEC_FORBIDDEN` |
|---|---|
| `routes/agent-v1.js` (approve) | `409` "Auto-validation cannot run on this host… Approval is blocked", recorded on `validationResult` |
| `utils/agentOrchestrator.js` | warns and does **not** set `state.validationErrors` or bump `fixAttempts` — no edit can unseal the host, so the repair loop would burn iterations on a phantom error |
| `utils/deploymentSelfHeal.js` | logs "skipping disk verification before redeploy" and keeps `validationErrors` empty instead of re-running the repair agent against an unfixable error |

## Verification

- `tests/host-exec-policy.test.js` (6 tests): production refuses; env opt-in does
  not unseal production; unset `NODE_ENV` is sealed; `staging`/`ci`/`prod`/
  `'Production '`/empty are sealed; only `test`/`development` allow; the message
  names the gate, points at the sandbox and no longer offers an env override.
- `tests/auto-validator-host-exec.test.js` (8 tests): the sealed result is a
  failure with `error`/`errors[].code`, `commandsRun: []`, no `skipped`;
  `VALIDATOR_ALLOW_HOST_EXEC=true` cannot unseal production; unset `NODE_ENV` is
  sealed; `test` still proceeds; and each of the three callers branches on
  `HOST_EXEC_FORBIDDEN` and none still reads `.skipped`.

## Still open (not in this change)

- `utils/sandboxExecutor.js`, `utils/terminalService.js`, `utils/ideRunner.js`
  and `utils/debugAdapter.js` keep their own per-feature flags
  (`SANDBOX_/TERMINAL_/IDE_ALLOW_HOST_EXEC`) and their own `NODE_ENV` checks.
  Those are product surfaces that *do* run on the host when explicitly enabled,
  so sealing them is a product decision, not part of #85. They should be moved
  onto `hostExecPolicy` — with the same no-override rule — before any of them is
  exposed to untrusted tenants.
- ~~Production validation remains unavailable until an isolated validator
  runner is wired up~~ — wired to the Docker sandbox the same day
  (`utils/sandboxValidator.js`); the hard refusal is now only the no-sandbox
  fallback.
