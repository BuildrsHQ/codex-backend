# VPS inventory & access

Two OVH VPS (both Sydney, AU) run the BuildrsHQ platform. Secrets are **not**
stored in this repo; the login password and SSH keys live locally under
`~/.ssh/` (`vps_password`, `buildrs_vps_ed25519`, `sandbox_vps`).

## App VPS — `139.99.237.121`
- OVHcloud, Sydney · 4 vCPU / 7.6 GB / 72 GB · Ubuntu 24.04.5
- SSH: `root@139.99.237.121` (key `~/.ssh/buildrs_vps_ed25519`)
- Runs the control plane via Coolify + Traefik:
  - backend `api.buildrshq.dev`
  - frontend `buildrshq.dev` + `www.buildrshq.dev`
  - admin `admin.buildrshq.dev`
  - Coolify UI `coolify.buildrshq.dev`, production Redis
- Ports: 22, 80, 443

## Deploy / Sandbox VPS — `51.161.176.81`
- OVH Australia (Sydney) · **8 vCPU / 24 GB / 200 GB NVMe** · Ubuntu 24.04
- SSH users (both in `docker` group):
  - `deployer@51.161.176.81` → feature deployments (`~/deployments`)
  - `ubuntu@51.161.176.81` → agent validation sandbox (`/opt/sandbox/work`)
  - key `~/.ssh/sandbox_vps`
- **Traefik v3.5.6** on 80/443 with Let's Encrypt (`letsencrypt` resolver).
- **Docker 29**; `/etc/systemd/system/docker.service.d/min-api.conf` sets
  `DOCKER_MIN_API_VERSION=1.24` — required so Traefik's Docker provider can talk
  to the daemon. Keep this; removing it breaks routing/certs.
- ufw allows 22/80/443. 8 GB swap.
- Tailscale: `deploy-sandbox` = `100.82.1.22`, `tag:sandbox`.
- DNS: `*.buildrshq.dev` **A → 51.161.176.81** (Cloudflare, **DNS-only/grey**
  so Traefik can complete the HTTP-01 challenge).

## Backend env that points at it (Coolify)
- `DEPLOY_SSH_HOST=51.161.176.81`, `DEPLOY_SSH_USER=deployer`, `DEPLOY_SSH_PORT=22`
- `DEPLOY_DOMAIN=buildrshq.dev`, `DEPLOY_ROOT=~/deployments`
- `DEPLOY_TIMEOUT_MS=1800000`, `DEPLOY_UPLOAD_TIMEOUT_MS=600000`
- `SANDBOX_SSH_HOST=51.161.176.81`, `SANDBOX_SSH_USER=ubuntu`,
  `SANDBOX_WORKDIR=/opt/sandbox/work`
- Host keys pinned via `DEPLOY_SSH_FINGERPRINT` / `SANDBOX_SSH_FINGERPRINT`.

## Retired
- Old deploy host `62.238.115.127` — no longer referenced; wipe it.
- Old Vultr sandbox `149.28.169.36` — destroyed; removed from Tailscale + config.

## Health check
- App: `curl -s https://api.buildrshq.dev/readyz` → `200`, all containers healthy.
- Deploy: `https://<sub>.buildrshq.dev` → 200; `traefik` + `deploy-*` containers up;
  `tailscale status` shows `deploy-sandbox` online.
