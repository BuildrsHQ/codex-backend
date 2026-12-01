# Nigeria NDPA 2023 — Registration, DPO & DPIA Checklist

> Not legal advice. Confirm current NDPC guidance, fees and forms before filing (ndpc.gov.ng).

## 1. Are we a "data controller of major importance"?
NDPA 2023 / NDPC guidance: a controller/processor is of **major importance** where it processes personal data of **more than 2,000 data subjects in any 6-month period**, or processes **sensitive** data, or its processing is otherwise of significance (e.g. financial services). BuildrsHQ processes account, billing, code and communications data for its user base → **treat as major importance**.

Consequences: **register with the NDPC**, **designate a DPO**, keep records of processing, run DPIAs for high-risk processing, and meet the 72-hour breach rule.

## 2. NDPC registration checklist
- [ ] Create/confirm company account on the NDPC registration portal (or engage a licensed **DPCO** to file).
- [ ] Prepare: legal name, RC number, registered address, contact, description of processing, categories of data subjects/data, purposes, lawful bases, **cross-border transfers**, retention, security measures, DPO details.
- [ ] Confirm the **fee tier** from the current NDPC fee schedule (tiered by revenue/processing scale) — do not assume amounts.
- [ ] File and pay; retain the certificate/acknowledgement.
- [ ] Record the **renewal / annual return** date and owner.
- [ ] File updates on material changes (new processing, new sub-processors, new transfer destinations).

## 3. DPO / DPCO
- [ ] Appoint a **Data Protection Officer** with relevant knowledge (internal or external), **or** engage a Data Protection Compliance Organisation (DPCO) — Art/NDPA permits either.
- [ ] Give the DPO a written mandate: monitor compliance, advise on DPIA, be the NDPC/data-subject contact, handle complaints.
- [ ] Publish a **DPO contact** (e.g. `dpo@buildrshq.dev` or privacy@buildrshq.dev) in the privacy policy.
- [ ] Ensure the DPO reports to leadership and is resourced (not conflicted).

## 4. DPIA (required for high-risk processing)
High-risk triggers present here: **large-scale AI/code processing**, **automated agent execution**, monitoring of usage, and potentially sensitive content. Run a DPIA before launch and whenever processing materially changes.

DPIA outline:
1. Describe the processing (data, subjects, purposes, systems, processors, retention).
2. Necessity & proportionality (lawful basis, minimisation, retention, access controls).
3. Risks to data subjects (likelihood/severity).
4. Mitigations (encryption, access control, retention, pseudonymisation, AI no-training controls, DSAR tooling).
5. Residual risk + sign-off (DPO/owner/date).
6. Consultation with NDPC if residual high risk cannot be mitigated.
7. Review cycle (annually / on change).

## 5. Cross-border transfers
- [ ] Map all transfers (see `processors-and-ropa.md`): OVHcloud Sydney (AU), MongoDB Atlas, Cloudflare R2, Sentry, AI providers, Resend, Metered, payments.
- [ ] Use an NDPA-recognised transfer basis: adequacy decision (where issued), appropriate safeguards (SCCs/BCRs equivalent), or a statutory derogation.
- [ ] Keep transfer records and the executed SCCs/DPAs.

## 6. Records, rights, and breach
- [ ] Maintain **records of processing** (see `processors-and-ropa.md`).
- [ ] DSAR workflow: access, rectification, erasure, portability, objection, restriction — respond within the statutory period; verify identity.
- [ ] **Breach notification** to NDPC without undue delay and within 72 hours where feasible (see `breach-response.md`); notify data subjects where high risk.
- [ ] Privacy by design/default in new features; data minimisation.

## 7. Owner & dates
- Registration owner: __________  DPO/DPCO: __________
- File by: __________  Renewal: __________  DPIA review: __________
