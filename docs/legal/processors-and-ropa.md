# Processors, DPAs & Records of Processing (RoPA)

> Working tracker. Confirm each provider's current DPA/SCC and data location at signing. Not legal advice.

## 1. Processor / sub-processor tracker
| Provider | Role / data | Location | DPA | Transfer basis | Status |
|---|---|---|---|---|---|
| **OVHcloud** | app hosting (all app data in transit/at rest on VPS) | Sydney, Australia | obtain | SCC (AU not EU-adequate) | ☐ |
| **MongoDB Atlas** | database (accounts, content, logs) | confirm region | obtain | SCC/DPF (confirm) | ☐ |
| **Cloudflare R2** | object storage (uploads, avatars, deploy assets) | global edge | obtain | SCC/DPF | ☐ |
| **Cloudflare (DNS/edge)** | DNS + edge proxying (IP/traffic metadata) | global edge | obtain | SCC/DPF | ☐ |
| **Tailscale** | admin/VPN network access to our servers (device identity, IP) | US | obtain | SCC/DPF | ☐ |
| **Sentry** | crash diagnostics (errors, user id, route, device) | US | obtain | SCC/DPF | ☐ |
| **Resend** | transactional email | US | obtain | SCC/DPF | ☐ |
| **Flutterwave** | payments | NG/global | obtain | per contract | ☐ |
| **Paystack** | payments (NGN) | NG | obtain | per contract | ☐ |
| **Stripe** | legacy/test payments | US/IE | obtain | SCC/DPF | ☐ |
| **Google (Gemini, OAuth)** | AI prompts, SSO profile | US/EU | obtain | SCC/DPF | ☐ |
| **Groq** | AI prompts | US | obtain | SCC/DPF | ☐ |
| **Mistral** | AI prompts | FR | obtain | intra-EU | ☐ |
| **Anthropic** | AI prompts | US | obtain | SCC/DPF | ☐ |
| **Hugging Face** | AI prompts | US/EU | obtain | SCC/DPF | ☐ |
| **OpenRouter** | AI aggregator (routes to sub-processors) | US | obtain + sub-processor list | SCC/DPF | ☐ |
| **Metered** | TURN relay (IP, connection metadata) | global | obtain | SCC | ☐ |
| **Gravatar (Automattic)** | avatar lookup (email hash) | US | obtain | SCC/DPF | ☐ |
| **GitHub / Slack / Discord / Notion / Figma** | OAuth integrations (when user connects) | US/EU | their terms; user-authorised | per provider | ☐ |
| Meilisearch | code search (if enabled) | self-hosted | n/a | n/a | n/a |

**No-training confirmation:** obtain written confirmation from each AI provider that API content is not used to train models (PP-7/ToS-5 claim).

## 2. Records of Processing (RoPA) — Art. 30 GDPR / NDPA
| # | Processing | Data subjects | Data categories | Purpose | Lawful basis | Recipients | Retention | Transfers |
|---|---|---|---|---|---|---|---|---|
| 1 | Account & profile | users | identity/contact | provide service | contract | OVH, Atlas | account life | AU/US |
| 2 | Authentication & security | users | auth data, IP, lockouts | sign-in, security | contract / legitimate interest | OVH, Atlas | OTP 10m, lockout 30m, audit 90d | AU/US |
| 3 | Billing | customers | billing, provider IDs, recurring authorization tokens (encrypted) | payments, tax | contract / legal obligation | Flutterwave, Paystack, Stripe | account + tax | NG/US/EU |
| 4 | User content & collaboration | users | code, files, messages, transcripts, deploy assets | provide service | contract | OVH, Atlas, R2 | per policy | AU/US |
| 5 | Integrations | users | OAuth tokens, synced data | connected features | contract | OVH, Atlas, providers | until disconnect | AU/US |
| 6 | AI features | users | prompts (may include code), runs | AI features | contract / legitimate interest | Gemini/Groq/Mistral/Anthropic/HF/OpenRouter | per policy | US/EU |
| 7 | Support & comms | users | tickets, emails | support | contract / legitimate interest | OVH, Atlas, Resend | per policy | AU/US |
| 8 | Security monitoring | users | audit logs, IP, activity | security, abuse prevention | legitimate interest | OVH, Atlas | audit 90d | AU |
| 9 | Crash diagnostics | users | error, user id, route, device | stability | legitimate interest | Sentry | ~30–90d | US |
| 10 | Waitlist | prospects | name, email | outreach | consent | OVH, Atlas | until launch/opt-out | AU |
| 11 | Calls/meetings | users | IP, connection metadata, transcripts | real-time meetings | contract | Metered, OVH | per policy | global |

## 3. DPA request — outreach
Obtain each DPA from the provider's **Trust / Legal / GDPR** page, or email privacy/legal. Ask for all of:
1. Their standard **DPA / data processing addendum**, for countersignature.
2. The **EU SCCs (Module 2)** and **UK Addendum** (incorporated or added).
3. **Processing location(s)/region** for our data.
4. Current **sub-processor list** and change-notice process.
5. **(AI providers)** written confirmation that API/prompt content is **not used to train** models.
6. Security certifications (SOC 2 / ISO 27001) if available.

Priority order (highest data exposure first): **MongoDB Atlas, OVHcloud, Cloudflare R2, Sentry, Resend, AI providers (OpenRouter + upstream), Metered, payments (Flutterwave/Paystack/Stripe)**, then the OAuth app providers.

**Email template**
```
Subject: Data Processing Agreement request — CODEX ENTERPRISE LIMITED (BuildrsHQ)

Hello,

We are CODEX ENTERPRISE LIMITED (BuildrsHQ), a Nigerian data controller using
<product> in production. Please provide:

1. Your current Data Processing Agreement / addendum for us to execute.
2. The EU Standard Contractual Clauses (Module 2) and UK Addendum, or
   confirmation they are incorporated.
3. The processing location(s) where our data is stored/processed.
4. Your current sub-processor list and how you notify changes.
5. [AI providers only] Written confirmation that API/prompt content is not
   used to train your models.
6. Your security certifications (SOC 2 / ISO 27001) if available.

Company: CODEX ENTERPRISE LIMITED, 6 Igbile Street, Off Abuloma Road, Nigeria.
Contact: privacy@buildrshq.dev.

Thank you,
[Name], [Role]
```

Track each reply in the status column in §1 (☐ requested → ☑ received → ☑ executed).

## 4. Actions
- [ ] Execute DPAs with every processor in §1; store in `docs/legal/dpas/` (not in git if they contain personal data).
- [ ] Confirm each provider's data region + transfer mechanism; align with the privacy policy.
- [ ] Keep the AI no-training confirmations on file.
- [ ] Review RoPA quarterly and on any material change.
