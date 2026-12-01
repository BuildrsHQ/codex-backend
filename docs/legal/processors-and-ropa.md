# Processors, DPAs & Records of Processing (RoPA)

> Working tracker. Confirm each provider's current DPA/SCC and data location at signing. Not legal advice.

## 1. Processor / sub-processor tracker
| Provider | Role / data | Location | DPA | Transfer basis | Status |
|---|---|---|---|---|---|
| **OVHcloud** | app hosting (all app data in transit/at rest on VPS) | Sydney, Australia | obtain | SCC (AU not EU-adequate) | ☐ |
| **MongoDB Atlas** | database (accounts, content, logs) | confirm region | obtain | SCC/DPF (confirm) | ☐ |
| **Cloudflare R2** | object storage (uploads, avatars) | global edge | obtain | SCC/DPF | ☐ |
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
| 3 | Billing | customers | billing, provider IDs | payments, tax | contract / legal obligation | Flutterwave, Paystack, Stripe | account + tax | NG/US/EU |
| 4 | User content & collaboration | users | code, files, messages, transcripts | provide service | contract | OVH, Atlas, R2 | per policy | AU/US |
| 5 | Integrations | users | OAuth tokens, synced data | connected features | contract | OVH, Atlas, providers | until disconnect | AU/US |
| 6 | AI features | users | prompts (may include code), runs | AI features | contract / legitimate interest | Gemini/Groq/Mistral/Anthropic/HF/OpenRouter | per policy | US/EU |
| 7 | Support & comms | users | tickets, emails | support | contract / legitimate interest | OVH, Atlas, Resend | per policy | AU/US |
| 8 | Security monitoring | users | audit logs, IP, activity | security, abuse prevention | legitimate interest | OVH, Atlas | audit 90d | AU |
| 9 | Crash diagnostics | users | error, user id, route, device | stability | legitimate interest | Sentry | ~30–90d | US |
| 10 | Waitlist | prospects | name, email | outreach | consent | OVH, Atlas | until launch/opt-out | AU |
| 11 | Calls/meetings | users | IP, connection metadata, transcripts | real-time meetings | contract | Metered, OVH | per policy | global |

## 3. Actions
- [ ] Execute DPAs with every processor in §1; store in `docs/legal/dpas/` (not in git if they contain personal data).
- [ ] Confirm each provider's data region + transfer mechanism; align with the privacy policy.
- [ ] Keep the AI no-training confirmations on file.
- [ ] Review RoPA quarterly and on any material change.
