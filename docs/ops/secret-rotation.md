# Secret Rotation Runbook

> Item 7 from the launch hardening list. No user writing needed — this is the checklist to execute from provider dashboards + hosting env. Mark each row's date when rotated.

## Ground rules

- Rotate **before launch** any key ever committed, shared over chat, or created during development.
- Rotating `JWT_SECRET` signs out every user (all sessions invalid) — fine pre-launch, schedule post-launch.
- Update the value in **both places** where it lives: the hosting provider env (Render → service → Environment) and your local `.env`. Do not paste values into this file or any doc.
- After rotation, revoke the old key at the provider.
- Ownership: [[DECISION: who has Render env access / who executes this. Recommend at least 2 trusted people.]]

## Secrets inventory (env name → provider → impact if leaked)

| Env var | Provider / dashboard | Impact | Rotate now? |
| --- | --- | --- | --- |
| `JWT_SECRET` | Generate locally (32+ random bytes) | Session forgery / account takeover | Yes (pre-launch, no users) |
| `ENTITLEMENT_SIGNING_SECRET` | Generate locally | Forged manual enterprise entitlements | Yes (dedicated; no JWT fallback in prod) |
| `ADMIN_API_KEY` | Generate locally | Admin ban/unban, enterprise, role-backfill access | Yes |
| `MONGODB_URI` (password) | MongoDB Atlas → Database Access → edit user password | Full database read/write | Yes |
| `PAYSTACK_SECRET_KEY` | Paystack dashboard → Settings → API Keys | Charge/refund on your account | Yes → verify with test webhook |
| `PAYSTACK_PUBLIC_KEY` | same | Low (client-side) | Pair with secret |
| `FLUTTERWAVE_SECRET_KEY` | Flutterwave → Settings → API | Charge on your account | Yes → verify with test webhook |
| `FLUTTERWAVE_WEBHOOK_HASH` | Flutterwave → Webhooks → secret hash | Forged webhooks (fake payments) | Yes |
| `FLUTTERWAVE_PUBLIC_KEY` | same | Low | Pair with secret |
| `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` | Stripe → Developers → API keys / Webhooks | Charges + forged webhooks | Yes (rail retired from routing but webhooks may still verify) |
| `EMAIL_PASSWORD` / `EMAIL_USER` | Gmail app password or SMTP provider | Send-as-your-domain email | Yes |
| `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_SECRET` | Google Cloud Console / GitHub → OAuth Apps | OAuth flow impersonation | Yes |
| `SLACK_CLIENT_SECRET`, `DISCORD_CLIENT_SECRET`, `NOTION_CLIENT_SECRET`, `FIGMA_CLIENT_SECRET` | each provider's app settings | Same | Yes |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | each AI provider console | Billing abuse | Yes |
| `DEPLOY_SSH_KEY` | Generate new keypair; install public key on VPS `authorized_keys` | Root/deployer access to deployment VPS | Yes |
| `SENTRY_DSN` | Sentry project | DSNs are public-ish (write-only); rotate if it was ever secret-looking | When enabling |
| `TURN_CREDENTIAL` / `TURN_USERNAME` | TURN provider (if any) | Relay abuse | Verify provider + rotate |
| `ENTITLEMENT_SIGNING_SECRET_PREVIOUS` | Generate locally | Verifies old signatures during rotation only | Yes, paired with primary |
| `SECRET_ENCRYPTION_KEY` | Generate locally (32+ random bytes) | Decrypts stored integration/MCP secrets | Yes |
| `TERMINAL_SSH_KEY` | Generate new keypair; install public key on terminal VPS | Terminal access to the VPS | Yes |
| `TURN_STATIC_SECRET` | TURN provider / coturn config | Forged TURN credentials / relay abuse | Yes |
| `VSCODE_EXTENSION_TOKEN` | Generate locally | VS Code integration impersonation | Yes |
| `DEMO_AGENT_PASSWORD` | Generate locally | Demo support-agent login | Yes |

## Execution checklist

1. Create new key at provider (do not delete old yet).
2. Set new value in Render env + local `.env`.
3. Redeploy / restart the service.
4. Verify: login flow, one payment test (provider dashboard test mode), webhook test event delivered 200, OAuth connect flow, an AI call, deploy flow.
5. Revoke/delete the old key at the provider.
6. Record date + who rotated (keep a log outside this repo).

## Cadence after launch

- Quarterly for payment + AI keys; immediately on any team departure or suspected leak.
- `JWT_SECRET` rotation = forced sign-out; announce before doing it.
- Add a calendar reminder for the first quarterly pass [[DECISION: owner]].
