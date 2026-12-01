# Host-exec & container-exec inventory (P0-5)

Every child_process / docker / pty use, classified. Goal: **no user code runs inside the backend container in production**. "User code" = commands derived from a user's project/repo/agent/spec.

## User-code execution (must fail closed in production)
| File:line | What | Gate |
|---|---|---|
| `utils/autoValidator.js` | project install command | production: isolated Docker sandbox (no caps, allowlisted image, workspace bind mount); dev/test: host. Hard refusal only when no sandbox exists |
| `utils/autoValidator.js` | project check/lint/test command | same as above |
| `utils/specVerificationRunner.js:120` | `execFile('/bin/sh','-c',cmd)` — spec verification | already fails closed: `NODE_ENV===production` returns `not_evaluated`; Docker sandbox used when available (`:171`) |
| `utils/sandboxExecutor.js:95` | `childSpawn` — host fallback for submitted code | `SANDBOX_ALLOW_HOST_EXEC=true` opt-in only (`:22`) |
| `utils/terminalService.js:481` | `node-pty` local shell | `TERMINAL_ALLOW_HOST_EXEC=true` opt-in; fail-closed in prod (`:36`) |
| `utils/ideRunner.js:16,505` | `spawn`/`spawnSync` — IDE run (host strategy) | host strategy requires `IDE_ALLOW_HOST_EXEC=true` (`:522`); docker/vps strategies used otherwise |
| `utils/debugAdapter.js:7,14` | `spawn` — debugger runs user code | `IDE_ALLOW_HOST_EXEC=true` or non-prod (`:14`) |

## Container-isolated execution (separate container, not the backend container)
| File:line | What |
|---|---|
| `utils/sandboxValidator.js` | `runEphemeral` per project command (install, typecheck, lint, test) for `autoValidator` in production |
| `utils/containerWorker.js:5,172` | dockerode over `/var/run/docker.sock`; `container.exec` |
| `utils/sandboxSecurity.js:149` | `container.exec` (ephemeral sandbox) |
| `utils/sandboxExecutor.js:176,257,388` | `container.exec` inside sandbox container |

> These run in a **separate** container, but they rely on the app host's Docker socket → removed by **P0-1** (runner/sandbox gateway), not P0-5.

## Trusted tooling (not user code)
| File:line | What |
|---|---|
| `utils/lspManager.js:185` | `spawn` of `typescript-language-server` / `pyright` from `node_modules` (executes trusted server, parses user files; does not run user programs) |
| `utils/gitService.js:47` | `execFileSync('git','--version')` |
| `utils/agentSocket.js:19` | `execSync` imported but unused |

## Deploy / remote (separate VPS over SSH; gated by the deployment feature)
| File:line | What |
|---|---|
| `utils/deploymentService.js:1,1871` | `spawn` / `execSync` (tar, build over SSH) |
| `utils/deployContent.js:279` | `execFileSync('tar', ...)` |
| `utils/vpsShell.js:164,233,299,332` | ssh2 `exec` → `docker exec` on the terminal/deploy VPS |
| `utils/ideRunner.js:601` | ssh2 `conn.exec` (vps strategy) |
| `utils/deploymentService.js` | ssh2 client (deploy) |

## Not process exec (Mongoose/redis query `.exec()`)
`utils/codeSearchService.js`, `utils/virtualFileSystem.js`, `utils/deployQueue.js` — database/redis query executors, not shell.

## Rule
`utils/hostExecPolicy.js` is the single source of truth for the validator gate. Any new user-code exec path must call `hostExecPolicy.assertHostExecAllowed({ name })` and fail closed in production.

That gate is a **hard seal**: host execution is allowed only when `NODE_ENV` is explicitly `development` or `test`. Production, staging, an unset `NODE_ENV` and any unrecognised value are all sealed, and **no env var can override it** — the former `VALIDATOR_ALLOW_HOST_EXEC` opt-in is gone. Production validation must use the isolated sandbox or VPS runner.
