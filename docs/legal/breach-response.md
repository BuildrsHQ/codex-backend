# Personal-Data Breach Response Runbook

> Ops + legal. Not legal advice. Times are statutory targets; adapt with counsel.

## 0. When this applies
Any confirmed or suspected loss, unauthorised access, disclosure, alteration or destruction of personal data — e.g. leaked keys, database exposure, mis-sent email, compromised account, container escape, third-party breach affecting us.

## 1. Timeline
| Phase | Target |
|---|---|
| Detect & open incident | immediately |
| Contain | as fast as possible (revoke keys, block, isolate) |
| Assess risk | same day |
| **Notify NDPC** | **without undue delay, within 72h** of awareness (where feasible) |
| Notify EU/UK supervisory authority (if GDPR applies) | **within 72h** of awareness |
| Notify US state AGs / affected residents | per state breach laws (often "without unreasonable delay") |
| Notify affected users | where high risk, without undue delay |
| Post-incident review | within 14 days |

## 2. Roles
- **Incident lead:** __________ (on-call engineer/CTO)
- **DPO / privacy:** __________
- **Comms:** __________
- **Legal counsel:** __________

## 3. Steps
1. **Detect & log** — open an incident ticket, timestamp everything, preserve evidence (don't wipe before capture).
2. **Contain** — rotate/revoke exposed secrets (JWT_SECRET, SECRET_ENCRYPTION_KEY, DB/Redis/R2/payment/AI keys), invalidate sessions (`tokenVersion`), block IPs, take snapshots.
3. **Assess** — what data, how many subjects, which jurisdictions, likelihood/severity of harm, whether encryption mitigated it.
4. **Decide notifications** — NDPC (Nigeria), EU/UK DPA + representative, US state AGs/residents, affected users. Do **not** notify if encryption made data unintelligible (document why).
5. **Notify** — use the templates below; coordinate with counsel/comms; never include unnecessary personal data in the notification itself.
6. **Remediate** — fix root cause, add controls, re-test.
7. **Review** — write a post-incident report, update DPIA/RoPA, update this runbook.

## 4. Notification content (minimum)
- Nature of the breach, categories and approximate number of subjects/records.
- Likely consequences.
- Measures taken/proposed to address it and mitigate harm.
- DPO/contact point (name, email, phone).

## 5. Templates (draft)
**NDPC / supervisory authority**
```
To: Nigeria Data Protection Commission (and/or EU/UK supervisory authority)
From: CODEX ENTERPRISE LIMITED (BuildrsHQ)
Subject: Personal data breach notification — [ref]

1. Controller: CODEX ENTERPRISE LIMITED, 6 Igbile Street, Off Abuloma Road, Nigeria.
2. Nature of breach: [describe]. Categories: [data types]. Approx. subjects: [N].
3. Likely consequences: [describe].
4. Measures taken: [containment, key rotation, session invalidation].
5. Measures proposed: [remediation].
6. Contact: [DPO name], [email], [phone].
7. Cross-border dimension: [EU/UK/US], representative: [name/contact].
```

**Affected users**
```
Subject: Important security notice about your BuildrsHQ account
We detected a security incident affecting [what]. [What happened, plainly.]
What we did: [containment]. What you should do: [reset password / review sessions /
watch for phishing]. Contact: privacy@buildrshq.dev.
```

## 6. Documentation (keep)
Incident log, timeline, evidence, risk assessment, notification copies, decision rationale, remediation, sign-off. Retain per legal-hold needs.
