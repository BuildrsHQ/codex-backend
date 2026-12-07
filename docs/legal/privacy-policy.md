# Privacy Policy — DRAFT

> **How to use this file**
> - `[[DECISION: ...]]` = you must choose/insert before publishing.
> - `[[VERIFY: ...]]` = a fact that must be confirmed with a provider or in code before publishing.
> - Everything else is written from verified code facts (2026-10-17). Statements marked **[do not publish until true]** must be deleted or activated only when the condition is met.
> - Base structure adapted from the General Legal CC0 "Privacy Policy (GDPR Enhanced)" template. Not legal advice.
> - Decisions recorded 2026-10-18 — open items: PP-6 (printable link), PP-8 (draft below, awaiting review), PP-11 (cluster-tier check), PP-15 (export-route conflict), provider policy links. See `docs/legal/decisions-needed.md`.

**Privacy Policy**

Effective as of December 1, 2026.

CODEX ENTERPRISE LIMITED (and our subsidiaries and affiliates) ("**BuildrsHQ**," "**we**", "**us**" or "**our**") provides an enterprise software development platform, including AI-assisted coding, preview sandboxes, deployment tooling, and team collaboration features (the "**Service**"). This Privacy Policy describes how we process personal information that we collect through the Service, our website, and related activities.

You can download a printable copy of this Privacy Policy here [[VERIFY: printable PDF — generate from the final published text and link it here]].

## Personal information we collect

**Information you provide to us.** Personal information you may provide through the Service includes:

1. **Contact and identity data**, such as your name, email address, phone number, company name, team size, role, goals, bio, professional title, social links, skills, timezone, language, and status.
2. **Account and authentication data**, such as your password (stored only as a bcrypt hash), one-time passcodes (short-lived), two-factor authentication data, sign-in lockout records, and single sign-on identifiers.
3. **Billing data**, such as subscription tier, billing status, payment provider customer identifiers, transaction references, amounts, and recurring payment authorization tokens and provider email tokens (stored encrypted at rest). We do **not** store card numbers or bank account numbers — payment details are collected and processed directly by our payment providers.
4. **User content and media**, such as the code you write or import, repository file contents (indexed to power code search), uploaded files and logos, chat and meeting messages, meeting transcripts, support conversations, terminal histories, and comments.
5. **Communications data**, such as your support conversations and feedback.
6. **Waitlist data**, if you join the waitlist: name and email.

**Data from third-party sources.** If you sign in through Google, GitHub, Slack, Discord, Notion, or Figma, we receive profile information (such as name, email, and avatar) from that provider. If you connect an integration, we store OAuth tokens so the Service can act on your behalf (for example, reading repositories or posting messages). When you provide an email address to us, we may send a hash of it to Gravatar to retrieve an avatar image.

**Automatic data collection.** As you use the Service, we automatically collect technical data such as IP addresses (recorded in security audit logs and short-lived sign-in lockout records), timezone settings, device/browser information, and session metadata. We also keep internal, aggregate usage metrics (for example, a per-user daily activity flag used to calculate active users and retention). We do **not** collect precise geolocation, biometric data, or government identification numbers, and we do **not** use third-party advertising or product-analytics trackers or session-replay technology. We use crash and error diagnostics (Sentry) that record error details, an internal user identifier, the affected page route, device/browser information and limited performance traces — never your code, messages, email, or payment details. Request bodies and URL query strings are stripped before diagnostics are sent. Diagnostics run only when configured for production.

## Tracking technologies

We use cookies and browser storage only as needed to operate the Service (sign-in sessions and preferences). We do not use advertising, analytics, or social-media cookies, we do not use pixel tags in our emails, and we do not use session-replay technology. See our Cookie Notice for the exact list and how to control them.

## How we use your personal information

We use personal information to:

- provide, operate, and secure the Service, including creating and maintaining your account, running sandboxes and previews, and providing AI-assisted features;
- process payments, manage subscriptions, and send billing-related notices;
- send service communications (security alerts, product updates) and, where permitted, marketing messages you can opt out of;
- provide customer support;
- detect, investigate, and prevent fraud, abuse, and security incidents (including IP addresses in audit logs);
- comply with legal obligations and enforce our Terms of Service.

**AI features.** When you use AI-assisted features, the prompts you submit — **which may include your source code** — are transmitted to the AI providers that power the relevant feature (see "How we share" below). We do not use your content to train AI models, and our AI providers are not permitted to train on your prompts or output. If you connect a local model (e.g. Ollama or LM Studio on your own machine), that content is not sent to us for processing by third-party AI providers.

**Legal bases (GDPR).** Where the GDPR applies, we rely on: performance of our contract with you (operating the Service, billing); legitimate interests (security, abuse prevention, service improvement, communicating about the Service); consent (optional communications, any optional processing); and compliance with law (tax, accounting, legal requests).

## Retention

We retain personal information only as long as described below. These periods are enforced automatically in our systems unless noted.

| Data | Retention |
| --- | --- |
| One-time passcodes | About 10 minutes |
| Sign-in lockout records (email/IP) | About 30 minutes |
| Debug rooms | 2 hours |
| Terminal histories | 7 days |
| Preview sandboxes | 24 hours |
| Team invitations | 7 days |
| Real-time collaboration sessions | 7 days |
| Bug-handoff / debugging data | 30 days |
| Notifications and deployment records | 30 days |
| Crash/error diagnostics (Sentry) | Per Sentry retention (typically 30–90 days) |
| Security audit logs (including IP addresses) | 90 days |
| Account, projects, files, messages | While your account is active, then deleted with your account (see below) |
| Billing and tax records | Retained as required by tax/accounting law (for example, invoices/payment records); account deletion removes your profile but may retain limited billing records for that statutory period |
| Backups (hosting database) | Hosting database backups follow the provider's snapshot schedule: hourly snapshots for 7 days, daily for 7 days, weekly for 4 weeks, monthly for 12 months, and yearly for up to 1 year. [[VERIFY: these are MongoDB Atlas numbers for dedicated clusters (M10+); shared/free tiers keep no backups. Confirm your cluster tier and any Render disk snapshot retention before publishing.]] |

## How we share your personal information

We do not sell your personal information, and we do not share it for targeted advertising. We share it with service providers who process it on our behalf or as needed to operate the Service:

- **Cloud hosting** — **OVHcloud** (Sydney, Australia) runs the application on our own managed VPS infrastructure; **MongoDB Atlas** hosts the database; **Cloudflare R2** stores uploaded files, profile images and deployment assets and serves them through a public URL; Cloudflare also provides DNS and edge proxying.
- **Payment processors** — Flutterwave and Paystack collect and process your payment details directly; card details and bank account numbers never reach our systems. Legacy subscriptions and trial card-setup flows may still be processed by Stripe. [[VERIFY: Stripe trial-billing and legacy webhook endpoints are still mounted — keep Stripe disclosed until they are decommissioned; add each provider's privacy-policy link at publication.]]
- **AI providers** — Google (Gemini), Groq, Mistral, Anthropic, Hugging Face, and OpenRouter. OpenRouter is an aggregator and may route a request to one of several underlying model providers (such as Anthropic, OpenAI, or Google) depending on the model you select. Prompts may include your source code. We do not use your content to train AI models, and these providers are not permitted to train on your data. If you connect a local model that you run yourself, that content is not sent to these providers.
- **Code search** — our search index (MongoDB; Meilisearch when enabled) indexes repository file contents so you can search them.
- **Email delivery** — Resend, for account, invitation, and notification emails.
- **Identity providers** — Google, GitHub, Slack, Discord, Notion, and Figma, when you connect them. We store the access tokens you authorize and use them only to provide the connected features.
- **Avatars** — Gravatar (email hash lookup).
- **Calls** — a managed TURN relay operated by Metered (metered.ca, including `*.metered.live`) processes WebRTC connection metadata, including IP addresses, to connect real-time meetings.
- **Crash diagnostics** — Sentry receives error details, an internal user identifier, the affected page route, device/browser information and limited performance traces when crash reporting is enabled. Request bodies and URL query strings are not sent.

We may also disclose personal information where required by law, to protect rights and safety, and in connection with a corporate transaction (merger, acquisition, or sale of assets).

## Your choices and rights

- **Access and update** — you can review and update your profile information in your account settings.
- **Export** — you can request a copy of your personal information at privacy@buildrshq.dev, and where the option is available in your account settings you can export your data directly. We provide it in a portable, machine-readable format where the law requires it.
- **Delete your account** — you can delete your account from your account settings. Deleting your account removes your profile and associated content (including uploaded files and collaboration data) and returns a per-category summary. Please note: (a) integration connection records and synced integration data (e.g. connected GitHub repositories) are retained as records of the connection; (b) copies held by third parties (for example, payment processor records) are not deleted by this action and are governed by their own policies; and (c) sign-in tokens expire within 24 hours; and (d) limited billing/tax records may be retained as required by law.
- **Marketing emails** — you can opt out of non-essential emails using the unsubscribe link or your notification settings; you will still receive service and billing notices.
- **Cookies** — see our Cookie Notice.

**California and other U.S. state residents.** If you reside in a state with a comprehensive privacy law — for example California (CCPA/CPRA), Colorado, Connecticut, Virginia, Texas, or Oregon — you may have the right to: know whether we process your personal information and which categories we collect; access and receive a copy of it; correct inaccurate information; delete your personal information; obtain a portable copy; and appeal our decision on a rights request. We do not sell personal information, do not share it for targeted advertising, and do not use it for profiling that produces legal or similarly significant effects. To exercise these rights, use the in-product tools described above or contact us at privacy@buildrshq.dev. We will verify your request using your account details, respond within the time required by law, and will not discriminate against you for exercising these rights. Where the law allows, you may designate an authorized agent to submit a request on your behalf. This notice is provided at or before collection (for example, at sign-up), and we honour browser opt-out preference signals such as Global Privacy Control.

**Sensitive personal information.** Under the CPRA, account log-in credentials (your email together with your password) are treated as sensitive personal information. We use them only to authenticate you and secure your account, and we do not use them to infer characteristics about you. You may ask us to limit the use of sensitive personal information to what is necessary to provide the Service.

## Security

Passwords are hashed with bcrypt. OAuth tokens, payment authorization tokens and connection secrets (including deployment secret variables) are encrypted at rest. We use HTTPS in transit, role-based access for our systems, rate limiting and lockouts, and security audit logging. No internet service can guarantee absolute security, but we design our systems to minimize what we store and how long we keep it.

**Data breaches.** If we become aware of a personal-data breach that is likely to result in a risk to your rights, we will notify the relevant authority without undue delay and, where required, within 72 hours — for example the Nigeria Data Protection Commission (NDPC) and, where applicable, EU/UK supervisory authorities and U.S. state authorities — and we will notify affected users where the law requires it.

## International data transfer

We may process your personal information in countries other than yours, including where our providers operate (for example, the United States). Where required, we rely on appropriate safeguards for such transfers, including the European Commission's Standard Contractual Clauses (and the UK Addendum where applicable).

## Children

The Service is not intended for use by anyone under 18 years of age, and we do not knowingly collect personal information from children.

## Changes to this Privacy Policy

We may update this Privacy Policy from time to time. If we make material changes, we will notify you by email or a prominent notice in the Service. The "Effective as of" date above reflects the latest revision.

## How to contact us

- **Email:** privacy@buildrshq.dev
- **Mail:** CODEX ENTERPRISE LIMITED, 6 Igbile Street, Off Abuloma Road, Nigeria [[VERIFY: confirm the full postal form (city/state) for publication]]

## Notice to European users

Where the GDPR or UK GDPR applies, we are the controller of the processing described in this policy. You have the rights to access, correct, delete, transfer, restrict or object to processing, and to withdraw consent at any time — use the contact details above or the in-product tools. You also have the right to lodge a complaint with your local supervisory authority. We may transfer personal information outside Europe (including to the United States, and to our hosting in Australia) using appropriate safeguards such as the Standard Contractual Clauses and, where applicable, the UK Addendum and the EU-U.S. Data Privacy Framework for participating U.S. providers. Because we are not established in the EU or UK, we will appoint and identify an EU representative and a UK representative where Article 27 of the GDPR / UK GDPR requires it; their contact details will be published here.

**Nigeria (NDPA 2023).** CODEX ENTERPRISE LIMITED is a Nigerian data controller. Under the Nigeria Data Protection Act 2023 you have the right to be informed, to access, to rectify, to erase, to restrict, to object, to data portability, and not to be subject to decisions based solely on automated processing where those decisions have legal or similarly significant effects. You can exercise these rights through the in-product tools or at privacy@buildrshq.dev. If you are not satisfied with our response, you may lodge a complaint with the Nigeria Data Protection Commission (NDPC) at https://ndpc.gov.ng. Transfers of personal data out of Nigeria are made under an adequacy decision, appropriate safeguards, or another lawful transfer mechanism recognised by the NDPC. Where our processing is of "major importance" under the NDPA, we will register with the NDPC and appoint an appropriate data-protection officer or compliance organisation.

---

This document was adapted from a template prepared and made publicly available by General Legal, PC ("General Legal"). It is provided for general reference purposes only and does not constitute, and should not be construed as, legal advice. Use of this template does not create an attorney-client relationship with General Legal. General Legal has not reviewed, and takes no position on, any modifications made to this document or the deal terms it is used to document.
