# Backups / DR — plan & optional interim (2026-12-01)

## Managed DR (recommended — no custom script, no secrets copied)
1. **OVH VPS snapshot** — OVH panel → VPS → **Snapshots → Take a snapshot** (whole-host rollback). Enable automatic snapshots if offered. Take one now while healthy.
2. **R2 object versioning** — Cloudflare → **R2 → bucket `buildrshq` → Settings → Object Versioning → Enable** (protects uploads/avatars from overwrite/delete).
3. **Atlas restore test** — MongoDB Atlas → **Backup** → confirm snapshots on; **restore to a temporary cluster** (not prod), verify data, delete the temp. Proves restores work.

## Optional interim (app-level DB + config dump) — NOT recommended by default
A cron/script on the VPS that:
1. `mongodump` Atlas (reads `MONGODB_URI` from the backend container env, without printing it) → compressed archive of the `buildrs` DB.
2. Tarballs Coolify + app config (`/data/coolify`, generated `docker-compose.yaml`/`.env`) — **these contain secrets** (DB URI, JWT, `SECRET_ENCRYPTION_KEY`, R2 keys, payment/AI keys).
3. Writes to `/root/backups` with retention (keep N days); optionally uploads to R2.

### What it changes
Nothing in the app — only an added cron job + a backup folder. Gives an app-level restore point (DB + config) independent of Atlas/OVH.

### Caveats
- Copies **secrets to disk** → must be encrypted (`age`/`gpg`) + locked-down perms, else it's a security risk and conflicts with "don't store secret values".
- Stored **on the VPS** → dies with the VPS; real DR requires shipping **off-box (R2)**, which means the script needs R2 creds + an encryption-key management process.
- Not a substitute for OVH host snapshot, Atlas managed backups/PITR, or R2 versioning.

### Recommendation
Do the three managed items. Only add the interim if a self-contained DB+config dump is specifically wanted — and then **encrypt it and store it in R2**.

## Current status
- [ ] OVH VPS snapshot
- [ ] R2 versioning
- [ ] Atlas restore test
- [ ] (optional) interim DB+config dump
