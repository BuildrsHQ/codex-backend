# Deploy runbook

OVH VPS-2 was unavailable by region, so this runbook is provider-agnostic:
use any **Ubuntu 24.04 LTS** VPS with at least **4 vCPU / 8 GB RAM / 40 GB
NVMe**. Keep the untrusted sandbox on a separate provider/VPS.

Current image state: backend + frontend build and pass the Docker smoke;
Trivy reports **0 fixed HIGH/CRITICAL** and **0 secrets**. The fixed-only gate
is clean. Debian 12 still has 39 **vendor-unfixed** base CVEs (see Residual).

## 1. Provision

- App VPS: Ubuntu 24.04 LTS, SSH key only.
- Provider firewall: inbound `22/tcp`, `80/tcp`, `443/tcp`; nothing else yet.
- Sandbox VPS: separate account/provider; no public application ports.

## 2. Host baseline (SSH)

From this repo:

```bash
scp scripts/host-baseline.sh root@APP_IP:/tmp/host-baseline.sh
ssh root@APP_IP 'SSH_PORT=22 ENABLE_COTURN=0 bash /tmp/host-baseline.sh'
```

It sets UTC, 2 GB swap, sysctl limits, journald cap, unattended security
updates, key-only SSH (only if a key exists), UFW, fail2ban, and Docker log
rotation when Docker exists. It does **not** install Docker or open app ports.

Docker publishes ports past UFW. Treat the provider firewall as authoritative.

## 3. Coolify

On the fresh VPS:

```bash
curl -fsSL https://cdn.coollabs.io/coolify/install.sh -o /tmp/coolify-install.sh
less /tmp/coolify-install.sh
sudo bash /tmp/coolify-install.sh
```

Create the admin account immediately. Point `coolify.example.com` at the VPS,
enable TLS through Coolify, create an API token, then close `8000/6001/6002`
in the provider firewall. Do not install Nginx/Apache; Coolify owns 80/443.

## 4. DNS

| Name | Purpose | Proxy |
|---|---|---|
| `coolify.example.com` | Coolify dashboard | Proxied after TLS works |
| `app.example.com` | Next.js | Proxied after TLS works |
| `api.example.com` | Backend | Proxied after TLS works |
| `turn.example.com` | coturn | **DNS-only** |

## 5. Build and publish images

Set GitHub repository variables before merging to `main`:

```text
NEXT_PUBLIC_API_URL=https://api.example.com
NEXT_PUBLIC_SOCKET_URL=https://api.example.com
```

These are **build-time** values for the frontend. The `Publish images`
workflow builds on PRs and scans without pushing; pushes to `main`/`v*` publish:

```text
ghcr.io/<owner>/buildrs-backend:sha-<full-git-sha>
ghcr.io/<owner>/buildrs-frontend:sha-<full-git-sha>
```

Trivy fails on fixed HIGH/CRITICAL (`ignore-unfixed`). Actions are pinned by
commit SHA. Use the SHA tag in Coolify so a tag move cannot change the image.

## 6. Data and storage

- **MongoDB Atlas Flex**: 5 GB / 100–500 ops/s, $8–30/mo. Add the app VPS IP
  to network access; use TLS in `MONGODB_URI`. Flex has daily snapshots (8
  days, no PITR). If data exceeds 5 GB, M10 is $56.94/mo.
- **Redis**: Coolify Redis service, password, private network, persistent
  volume. `REDIS_URL=redis://default:PASSWORD@redis:6379`.
- **R2**: private bucket, API token, CORS for `https://app.example.com`.
- **Sentry / OpenRouter / Resend / Turnstile**: create the project/key and
  store only in Coolify environment variables.

## 7. Deploy backend, then frontend

In Coolify: **Registries → GHCR** → log in with a token that has `read:packages`.

Create two **Docker Image** applications:

| App | Image | Internal port | Health |
|---|---|---|---|
| backend | `ghcr.io/<owner>/buildrs-backend@sha256:...` | 3000 | `/healthz`, `/readyz` |
| frontend | `ghcr.io/<owner>/buildrs-frontend@sha256:...` | 3001 | `/` |

Backend environment (minimum):

```text
NODE_ENV=production
PORT=3000
MONGODB_URI=mongodb+srv://...
MONGODB_MAX_POOL_SIZE=20
JWT_SECRET=<random>
SECRET_ENCRYPTION_KEY=<openssl rand -hex 32>
REDIS_URL=redis://default:PASSWORD@redis:6379
FRONTEND_URL=https://app.example.com
R2_ACCOUNT_ID=...
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_BUCKET=...
R2_PUBLIC_URL=https://files.example.com
OPENROUTER_API_KEY=...
SENTRY_DSN=...
RESEND_API_KEY=...
TURN_URL=turns:turn.example.com:5349
TURN_SECRET=...
FEATURE_DEPLOYMENTS=false
```

Do not expose 3000/3001 publicly; route only through Coolify/Traefik domains.
Keep `FEATURE_DEPLOYMENTS=false` until the deployment feature is explicitly
enabled.

## 8. coturn (after backend)

Install coturn on the host (not in a Coolify container) and use a DNS-only
`turn` record:

```text
listening-port=3478
tls-listening-port=5349
fingerprint
use-auth-secret
static-auth-secret=<openssl rand -hex 32>
realm=turn.example.com
external-ip=<public IP>
min-port=49152
max-port=65535
cert=/etc/letsencrypt/live/turn.example.com/fullchain.pem
pkey=/etc/letsencrypt/live/turn.example.com/privkey.pem
no-cli
no-multicast-peers
```

Open `3478/tcp+udp`, `5349/tcp+udp`, and `49152–65535/udp` at the provider.
Test with Trickle ICE. The backend issues time-limited credentials; the static
secret never reaches the browser.

## 9. Sandbox VPS

Separate provider/VPS, Docker only. No public app ports, no Atlas credentials,
no host Docker socket. App talks to it over an authenticated queue/API or
private tunnel. Restrict egress and snapshot it.

## 10. Verify and back up

- `/healthz` (liveness) and `/readyz` (Mongo + Redis) return 200.
- Login/OAuth/email/password reset.
- Project create; R2 upload/download; AI call with spend cap.
- WebSocket/Yjs collaboration; TURN with Trickle ICE.
- `FEATURE_DEPLOYMENTS=false` returns 404 on deploy routes.
- Sentry test event with PII scrubbed.
- Atlas snapshot restore to a scratch project; R2 versioning; VPS snapshot.
- Log rotation, swap active, memory limits, unattended upgrades.

## Residual risk

The fixed-only Trivy gate is clean. Both images still contain 39 **unfixed**
Debian 12 base CVEs (1 critical `zlib`; 38 high in util-linux/bsdutils, gzip,
libacl, libpam). No vendor fix exists in bookworm; trixie had no critical but
50 high unfixed. Mitigations: non-root, no shell/SSH inside the container,
private network, only 80/443 exposed. Document acceptance or approve a
minimal-base migration before production.
