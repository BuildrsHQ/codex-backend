# Legal & Data-Protection Review — 2026-12-01

Scope: Privacy Policy, Terms of Service, Cookie Notice — reviewed against **what the code actually collects** and against the laws of the jurisdictions BuildrsHQ targets/serves: **Nigeria (NDPA 2023)**, **EU/EEA + UK (GDPR)**, **US states (CCPA/CPRA + CO/CT/VA/TX/OR …)**, plus Canada (PIPEDA) and Australia (APP) as secondary.

> Not legal advice. Counsel items are flagged **[COUNSEL]**. This file records the gap analysis; the policy drafts were updated to match current reality.

---

## 1. What BuildrsHQ actually collects (verified from code)

| Category | What is collected | Where (source) | Purpose | Retention |
|---|---|---|---|---|
| Identity / contact | name, email, phone, location, website, social links, skills, bio, title, profile picture, timezone, language, status | `models/User.js` | account, profile, collaboration | account lifetime |
| Authentication | password (bcrypt hash), OTP codes, 2FA challenge data, SSO identifiers, JWT, sign-in lockouts (email/IP) | `User`, `OTP`, `TwoFactorChallenge`, `AuthLockout`, `routes/auth.js` | sign-in, security | OTP ~10 min; lockout ~30 min |
| Billing | plan/tier, status, provider customer ids, transaction refs, amounts; **no card/bank data** | `Subscription`, `Payment`, `BillingSchedule`, `Withdrawal` | billing, tax | account life + legal/tax |
| Content | code/repo files, code changes, chat & channel messages, **meeting rooms + transcripts**, standup, support tickets, terminal history, uploads, design-sync, figma snapshots | `CodeFile`, `ChatMessage`, `Message`, `MeetingRoom.transcript`, `TerminalLog`, `FileUpload`, `SupportTicket`, … | provide Service | varies (terminal 7d, etc.) |
| Integrations | OAuth tokens (AES-256-GCM encrypted), synced integration data (repos, messages), MCP server URLs/headers | `Integration`, `IntegrationData`, `McpServer` | connect features | until disconnect |
| Security / ops | audit log (email, **IP address**, event, details), admin audit, rate-limit/lockout keys, **per-user daily activity** (`UserActivityDay` → MAU/engagement/retention cohorts) | `AuditLog`, `AdminAudit`, `UserActivityDay`, `utils/*` | security, abuse prevention, **internal usage metrics** | audit 90d; activity per-account |
| AI | prompts (may include source code), agent/subagent runs, AI spend counters | `AIPairSession`, `AgentExecution`, `SubagentExecution`, `AiSpend` | AI features, spend caps | per policy |
| Waitlist | name, email | `Waitlist` | launch outreach | until launch/opt-out |
| Crash diagnostics | error events, **internal user id**, page route, device/browser, performance traces (10%); no request bodies, no replays, query strings stripped | `utils/sentryPii.js`, `buildrs-frontend/lib/sentryPii.js`, `buildrs-frontend/pages/_app.js` | stability | per Sentry plan (≈30–90d) |
| Comms | support conversations, feedback, emails (Resend) | `SupportTicket`, `EmailJob` | support | per policy |

**Not collected:** precise geolocation, biometrics, government IDs, card/bank numbers, advertising profiles, third-party product-analytics/ad trackers, session replay.

---

## 2. Third parties / processors — current reality vs the drafts

| Role | Current (production) | Draft said | Status |
|---|---|---|---|
| App hosting | **OVHcloud VPS (Sydney, Australia)** + Coolify | Render (Virginia, US East) | ❌ **wrong** |
| Database | **MongoDB Atlas** (region to confirm) | Render | ❌ incomplete |
| Object storage | **Cloudflare R2** (`*.r2.cloudflarestorage.com`) | Render storage | ❌ missing |
| Redis | self-hosted on the app VPS | — | ok |
| AI | **Google Gemini, Groq, Mistral, Anthropic, Hugging Face, OpenRouter** (aggregator) | Gemini, Groq, Mistral, Anthropic, OpenAI | ❌ wrong/incomplete |
| TURN relay | **Metered.live** managed (`*.metered.live`) | Hetzner (own infra) | ❌ **wrong** |
| Email | Resend (`EMAIL_*` SMTP unused) | Resend | ✅ |
| Payments | Flutterwave, Paystack, Stripe (test) | same | ✅ |
| Error monitoring | **Sentry (enabled)** | "do not publish until true" | ❌ must activate |
| OAuth | Google, GitHub, Slack, Discord, Notion, Figma | same | ✅ |
| Avatars | Gravatar | same | ✅ |
| Code search | MongoDB fallback (Meilisearch optional) | "Meilisearch own infra" | ⚠ minor |

---

## 3. Jurisdiction matrix

### Nigeria — NDPA 2023 (primary; entity is Nigerian)
- [x] Lawful basis + privacy notice — partially there (GDPR-style); add NDPA wording.
- [x] Data-subject rights (access/correct/delete/portability/object) — present; add **NDPC complaint** route.
- [ ] **Breach notification to NDPC (72h)** and to data subjects where high risk — **missing**.
- [ ] **Cross-border transfer** under NDPA (adequacy / safeguards + NDPC) — only GDPR SCCs mentioned.
- [ ] **DPO / Data Protection Compliance Organisation + registration** for a controller of "major importance" — **likely required**; **[COUNSEL]**.
- [ ] **DPIA** for high-risk processing (large-scale AI/code, monitoring) — recommended.

### EU / EEA + UK — GDPR / UK GDPR
- [x] Art 13/14 information — mostly present.
- [x] Lawful bases, rights, SCCs + UK Addendum — present.
- [ ] **Art 27 EU representative and UK representative** — likely required (no EU/UK establishment, targeting EU/UK); drafts call it "optional" — **[COUNSEL]**.
- [ ] **Breach notification (72h to supervisory authority)** — **missing**.
- [ ] **ePrivacy / cookie consent** — essential-only is fine; **functional localStorage** (editor drafts, standup cache) may need a consent basis — document the "strictly necessary" reasoning or add consent.
- [ ] **DPIA** (large-scale + AI) — recommended; Art 30 records + DPAs with processors — ops.
- [ ] **Consumer protection:** arbitration + Nigerian governing law must **not waive mandatory EU/UK consumer rights** — add carve-out (done in ToS).

### US — CCPA/CPRA + CO / CT / VA / TX / OR
- [x] Rights list, no-sale/no-share-for-ads, appeal, authorized agents — draft present (PP-8).
- [ ] **Sensitive personal information:** account log-in + password is "sensitive PI" under CPRA — disclose and add **right to limit**.
- [ ] **Notice at collection** — serve at/before signup (consent checkbox).
- [ ] **Global Privacy Control** signal — acknowledge (no sale/share, so limited).
- [x] Non-discrimination, verification — present.

### Canada (PIPEDA) & Australia (APP)
- [ ] If targeting CA/AU: add consent, access, breach-reporting language. Note data is **stored in Australia** (OVH Sydney) and processed in the US (Atlas/AI/Sentry) — relevant for transfer disclosures. Australia is **not** an EU-adequacy country → EU→AU transfers rely on SCCs.

---

## 4. Findings (prioritized)

**P0 — must fix before publishing / launch**
1. Hosting provider/region is wrong (Render → OVHcloud Sydney + Atlas + Cloudflare R2). *Fixed in policy.*
2. TURN operator is wrong (Hetzner → Metered.live). *Fixed.*
3. Sentry is enabled but the policy still says "do not publish until true" — activate the crash-diagnostics disclosure. *Fixed.* (Also satisfies launch-cutover's "don't enable Sentry before disclosing".)
4. AI provider list incomplete — add **OpenRouter** (routes to sub-processors) and **Hugging Face**. *Fixed.*
5. **Nigeria NDPA** section missing (rights, NDPC complaint, breach, transfers). *Fixed.*
6. **Data-breach notification** commitments missing. *Fixed in Security.*
7. **EU/UK Art 27 representative** likely required — **[COUNSEL]** + placeholder added.
8. **CPRA sensitive PI** (login credentials) not disclosed / no right to limit. *Fixed (US section).*
9. "We do not run product analytics" is inaccurate (`UserActivityDay`). *Fixed wording.*
10. Cloudflare R2 storage + **meeting transcripts** + **2FA** not explicitly disclosed. *Fixed.*
11. **Signup consent checkbox** (Terms/Privacy) missing — launch gate. **Code task.**
12. PP-15 export conflict — `GET /api/profile/export` exists but policy says no self-service export. **Decide:** expose in UI + document (recommended, supports GDPR portability) or keep internal-only.

**P1**
- NDPA registration + DPO/DPCO, DPIA, Art 30 records, DPAs with all processors. **[COUNSEL/OPS]**
- ToS arbitration: JAMS + Lagos seat under Nigerian law is unusual; mandatory consumer rights carve-out added; seat/rules **[COUNSEL]**.
- Cookie notice: state the legal basis for functional localStorage (strictly necessary) or add consent.
- Confirm **Atlas cluster region** (affects transfer disclosure); Sentry retention period disclosure.
- Accessibility contact uses a personal phone/email — prefer role addresses.

**P2**
- Canada/Australia/Brazil coverage if targeting; provider policy links; printable PDF (PP-6).

---

## 5. Documents updated in this pass
- `privacy-policy.md`: hosting/storage, TURN, AI providers, Sentry activation, analytics wording, meeting transcripts/2FA, Nigeria NDPA section, breach notification, EU/UK representative, CPRA sensitive PI, retention additions.
- `terms-of-service.md`: mandatory consumer-rights carve-out (EU/UK/Nigeria), NDPA reference, AI-output transparency, age.
- `cookie-notice.md`: clarify strictly-necessary basis + note data location.
- `decisions-needed.md`: status updates.

## 6. Still require counsel (do not treat as final)
- EU/UK Art 27 representatives.
- Nigeria NDPA registration / DPO / DPCO and DPIA.
- Arbitration seat/rules (JAMS vs Nigeria AMA 2023), governing-law venue.
- Enforceability of liability cap / warranties against mandatory local consumer law.
- Confirm Atlas region + provider DPAs + SCC/UK Addendum execution.
