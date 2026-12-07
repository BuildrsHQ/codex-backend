> **ARCHIVED (point-in-time)** — kept for history. Current state: `docs/ops/billing-flow.md` (billing) · `docs/ops/vps-inventory.md` (infra).

# Validator in the isolated sandbox — 2026-12-01

Follow-up to `host-exec-seal-2026-12-01.md`. The hard seal removed the env and
`NODE_ENV` bypasses, which left production approving nothing: `autoValidator`
refused every non-plan-only change because it could not run `npm ci` / `npm run
lint` / project tests without host execution, so `POST .../approve` returned 409
for every real change.

The commands still must not run on the backend host. They now run in the
**isolated Docker sandbox** instead, and the hard refusal is kept only as the
fallback for when no sandbox exists.

## Path selection

`autoValidator.validate()` picks the runner before anything executes:

| Environment | Runner |
|---|---|
| `NODE_ENV` is `development` / `test` | host `child_process.exec` (unchanged) |
| anything else (production, staging, unset) | `utils/sandboxValidator.js` → throwaway container |
| no Docker daemon reachable | `HOST_EXEC_FORBIDDEN`, no commands run |

Both runners produce the same result shape, so callers did not change:
`success`, `errors`, `warnings`, `commandsRun`, `summary`, `details`, plus
`error` (`HOST_EXEC_FORBIDDEN` / `VALIDATION_UNAVAILABLE`) on availability
failures.

## Container properties

`sandboxSecurity.runEphemeral()` (the provisioner's existing execution path) is
reused, with one addition: an optional `image` that must be on the
`sandboxImages.js` allowlist, so a caller cannot make the validator run a
backdoored image with the workspace mounted.

Per command: the workspace directory is bind-mounted at `/workspace`, the
command runs as `sh -c <project script>` inside the container, all capabilities
are dropped, `no-new-privileges`, memory/CPU/PID limits, `HOME=/tmp` and
`npm_config_cache=/tmp/.npm` so installs work against a bind mount, and the
container is force-removed afterwards (including on timeout). Commands run as
the host uid/gid so `node_modules` written through the mount stays host-owned.

- **One container per command.** Install, typecheck, lint and test each get a
  fresh container; `node_modules` persists through the bind mount. A hung check
  cannot poison the next one, and every run is cleaned up independently.
- **Network** defaults to `bridge` (the install needs the registry), never the
  host namespace. `SANDBOX_VALIDATOR_NETWORK=none` forces no networking once a
  registry mirror is available.
- **Images**: `node:22-alpine`, `python:3.11-alpine`, `golang:1.22-alpine`,
  `rust:1.78-alpine`, `openjdk:17-alpine`, `ruby:3.2-alpine`, `php:8.2-alpine`.
  `elixir`, `swift`, `dart` and `dotnet` have no allowlisted toolchain image, so
  they return `VALIDATION_UNAVAILABLE` rather than running `mix`/`swift`/`dart`
  in the wrong image or falling back to the host. **Adding validation for those
  languages means adding a pinned image to `sandboxImages.js`.**
- **Timeouts**: per command, clamped to 5 s – 15 min; install gets at least
  120 s, checks at least 60 s (same budget as the host path).

## Workspace mounting

`gitService.getWorkspacePath(workspaceId)` (`/tmp/codex-git/<workspaceId>`) is
what gets mounted. If that directory is empty — files only exist in Mongo as
`CodeFile` docs — the workspace is hydrated from the VFS first, but only when the
directory is empty: an existing directory may hold in-flight edits the host path
would have validated as-is, and hydration would discard them. `process.cwd()` is
never mounted (the host path's fallback), because that would expose the backend.

An empty workspace, a non-absolute path, or a language with no image returns
`VALIDATION_UNAVAILABLE` before any container starts.

## Failure semantics tightened here

Three cases previously read as a pass because `errors` stayed empty:

- a check that exited non-zero without parseable output (crash, missing binary,
  **timeout**) — now `success: false`, summary `… exited non-zero without
  parseable errors`;
- a failed install — now always `success: false` (dependencies missing means
  nothing was actually checked);
- approval in general — `routes/agent-v1.js` now blocks on **any**
  `success: false`, not just a non-empty `errors` array, and returns a message
  specific to the failure code.

The orchestrator and the self-heal loop branch on `error` instead of a code, so a
sandbox that cannot run does not get fed back to the agent as a fixable code
defect.

## Verification

- `tests/auto-validator-sandbox.test.js` (10 tests): install + every check go
  through `sandboxValidator.runCommand` with the workspace dir and language and
  never the host; python uses its image; Docker unavailable → `HOST_EXEC_FORBIDDEN`
  with nothing run; parsed errors from container output; non-zero exit without
  output still fails; failed install fails; language without image refused
  before Docker; empty workspace not mounted; hydration only when empty;
  no re-hydration over existing files.
- `tests/sandbox-validator.test.js` (8 tests): `sh -c` wrapping, allowlisted
  image per language, non-zero exit throws with the log, no-workspace and
  no-image refusals, `none` network, timeout clamping, and `runEphemeral`
  rejecting a non-allowlisted image.
- With the seal, host-policy, sandbox, deployment-self-heal and approval
  suites: **153 tests passing**.
- Real Docker run on this host (`node:22-alpine`, pulled fresh): a command
  executed inside the container reported `cwd=/workspace`, read a file from the
  bind-mounted workspace, and the container was gone afterwards
  (`docker ps -a --filter name=sandbox_prov` empty). A `process.exit(3)` check
  produced `Validation failed: boom exited non-zero without parseable errors`.

## Approval budget

Approval runs auto-validation inside the request, so the timeouts are a product
budget, not just a safety valve. A first sandbox run pays a cold `npm ci`, which
was previously capped at 60 s per command — too small for a large workspace.

| Knob | Default | Meaning |
|---|---|---|
| `VALIDATOR_APPROVE_COMMAND_TIMEOUT_MS` | 180000 (3 min) | Per-command cap for checks |
| `VALIDATOR_APPROVE_BUDGET_MS` | 600000 (10 min) | Whole validation: every command is clamped to what is left |
| install floor (internal) | 180000 (3 min) | The install step never gets less than this, even if the per-command cap is lower |

When the budget runs out the result is `VALIDATION_TIMEOUT` with a summary naming
the step, and approve returns 409 with that message rather than hanging. A
command that hits its own timeout is reported as `VALIDATION_TIMEOUT` too, not as
an unparseable code error. The orchestrator and self-heal loop ignore the code
(same as the other availability errors) instead of asking the agent to "fix" it.

## Still open

- **Install needs egress.** With `SANDBOX_VALIDATOR_NETWORK=none` the install
  step cannot fetch packages; a registry mirror or a pre-warmed
  `node_modules`/vendor cache is needed before that can be the default.
- Approval budget is now explicit (see below) but still time-boxed: a workspace
  whose install alone exceeds the total budget cannot be validated in-request.
- `sandboxExecutor`, `terminalService`, `ideRunner` and `debugAdapter` still use
  their own host-exec flags (unchanged by this work).

## Test-environment note

`tests/auto-validator-host-exec.test.js` mocks `sandboxValidator.isAvailable()`
to `false`, because CI machines without Docker would otherwise take the sandbox
path and try to start containers. The sandbox path itself is covered by
`tests/auto-validator-sandbox.test.js` with a mocked runner, and by the real
Docker run above.
