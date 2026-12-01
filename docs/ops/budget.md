# Budget, Hosting & Remaining Spend

Source: `BuildrsHQ_Budget_Breakdown_v2.pdf` (FX used in the file: NGN 1,370.55 / USD). Amounts below are USD.

## 1. Allocation (from the file) — total $10,000
| Item | Type | Budget | % | Spent (recorded) | Remaining |
|---|---|---:|---:|---:|---:|
| Infrastructure & AI credit (6 months) | Monthly ~$170/mo + AI credit | **1,300** | 13.0 | 0 (no invoices logged) | **1,300** |
| Equipment (2 laptops) | One-time | 2,000 | 20.0 | – | 2,000 |
| Security review & legal | One-time | 1,750 | 17.5 | – | 1,750 |
| Contributor incentives | One-time (NGN 150k/person) | 440 | 4.4 | – | 440 |
| Marketing & first users | One-time | 1,100 | 11.0 | – | 1,100 |
| Internet access | Allowance | 51 | 0.5 | – | 51 |
| **Reserve / further sprints** | Held | **3,359** | 33.6 | – | **3,359** |
| **TOTAL** | | **10,000** | 100 | 0 | **10,000** |

**What remains, in total:** **$10,000 − recorded spend ($0) = $10,000.** Of that, **$3,359 is Reserve** (released only with all cofounders' agreement), and **$6,641 is spendable** across the operating lines.

**What remains, from the file:** no line has recorded spend yet (only the VPS is now actively accruing), so every line is effectively intact. The Infrastructure & AI envelope ($1,300 / 6 months) is the one being consumed now by hosting + AI usage.

## 2. Hosting — specifically
**Current hosting (verified on the VPS, `139.99.237.121`):**
- **OVHcloud VPS**, Sydney (AU) · Ubuntu 24.04.5 · kernel 6.8
- **4 vCPU** (Intel Haswell) · **7.6 GB RAM** (1.7 GB used) · **72 GB disk** (18 GB used / 55 GB free) · **2 GB swap**
- Uptime ≈ 2d 14h; Docker: 20 images (7.5 GB, 4.8 GB reclaimable), build cache 5.9 GB (4.5 GB reclaimable)
- Runs: Coolify + Traefik, backend, frontend, prod Redis; Atlas + Cloudflare R2 + Metered TURN are external.

| Hosting line | Provider | Est. monthly | Notes |
|---|---|---:|---|
| App VPS (Coolify, Redis) | OVHcloud VPS-2 | **~$15–25** | confirm OVH invoice |
| Database | MongoDB Atlas **Flex** | **~$8–30** | 5 GB plan; upgrade only on pressure |
| Object storage | Cloudflare **R2** | **~$0–5** | 10 GB free, no egress fees |
| Cache/sessions | Redis (self-hosted on VPS) | **$0** | no separate service |
| TLS | Let's Encrypt (Coolify) | **$0** | |
| DNS | Cloudflare/Spaceship | **~$0–1** | domain renewal separate |
| Error monitoring | Sentry | **$0** (free) → $26 optional | free tier at launch |
| Email | Resend | **$0** (free 3k/mo) → $20 optional | |
| TURN relay | Metered.live | **$0–?** | managed; usage-based |
| **Hosting subtotal (excl. AI)** | | **≈ $25–55/mo** | **well under the $170/mo target and the earlier $66/mo infra-only target** |
| AI usage (separate credit) | Groq/OpenRouter/Anthropic/Gemini/Mistral/HF | usage-based | loaded in portions; per-user caps |

**Hosting remaining against the file:** the file set ~**$170/mo** (~$1,020 over 6 months) plus AI credit inside the **$1,300** envelope. At the current planned stack (~$25–55/mo hosting → ~**$150–330 over 6 months**), roughly **$970–1,150 of the $1,300 line remains** for AI credit and headroom — the hosting part is **well within budget**.

**Hosting tasks still open:** DNS cutover (apex `buildrshq.dev` + `api.buildrshq.dev` → VPS) · backups/DR (Atlas restore test, R2 versioning, OVH snapshot) · separate sandbox VPS for agent jobs (budget allows 1–2 VPS; not provisioned) · prune Docker (reclaim ≈4.5 GB cache + 4.8 GB images) · monitoring/alerts.

## 3. What remains (from the ops/legal markdown files)
From `docs/ops/launch-cutover.md`, `docs/legal/decisions-needed.md`, `docs/legal/compliance-review.md`:
- **Cutover:** pause Render → flip DNS → TLS → smoke. (only remaining deploy step)
- **Backups/DR:** Atlas restore test, R2 versioning, VPS snapshot.
- **Legal/ops:** execute processor **DPAs** (see `processors-and-ropa.md`), appoint **EU/UK representatives**, **NDPA registration + DPO/DPIA**, arbitration counsel, printable policy PDF, publish at final URLs.
- **Execution:** provision sandbox VPS / `TERMINAL_SSH_*` (terminal currently fail-closed); keep `FEATURE_DEPLOYMENTS=false`.
- **Code/PR:** merge PR #84 (mergeable; CI red on main's pre-existing tests).

## 4. Notes
- Only the **Reserve ($3,359)** and the **Infrastructure envelope remainder** are realistically "in play" before month 6; equipment/legal/contributors/marketing are committed or pending invoices.
- Record every invoice (date, amount, line) to keep "remaining" accurate; none are logged in the file yet.
