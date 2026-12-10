# Pillar 5: Data Protection, GDPR, Reprocessing & Contractual Safety

Every finding in this pillar MUST be verified against **actual schema definitions, API routes, background jobs, and CLI scripts** — never assume compliance features exist because a column or doc mentions them.

> **Internal / Non-PII Systems:** If the audited project processes zero personal data (e.g. an internal build pipeline, synthetic metrics aggregator, or public open-data mirror), set `compliance.notApplicable` with a clear technical explanation rather than inventing empty GDPR rows.

---

## 1. Code-Grounded GDPR & Privacy Scorecard (`compliance.gdprScorecard[]`)

Audit these 6 mandatory areas directly in the codebase, marking each `"ok"`, `"warn"`, or `"critical"` and setting the canonical `category` enum (`"encryption" | "dsar" | "erasure" | "retention" | "audit" | "residency" | "general"`):

| Area | Exact Codebase Checks to Perform |
| --- | --- |
| **1. Multi-Tenant Isolation & Encryption at Rest** | Are tenant IDs (`org_id`/`tenant_id`) enforced via composite FKs, mandatory repository params, or PostgreSQL RLS? Is there an integration test proving cross-tenant isolation? Are channel/third-party credentials encrypted with authenticated encryption (AES-256-GCM + AAD) or Cloud KMS? Is KMS actually implemented or stubbed? |
| **2. Right of Access / Portability (DSAR Export — GDPR Art. 15/20)** | Search all routes for `export`, `dsar`, `download`, `GET /contacts/{id}` or user-data bundles. Can an operator export ALL data belonging to a data subject (profile, identities, conversations, messages, attachments, notes) in machine-readable JSON within 30 days without ad-hoc SQL? |
| **3. Right to Erasure / Deletion / Redaction (GDPR Art. 17 / CCPA)** | Search for `DELETE` routes on contacts/users/orgs and check whether schema columns like `redacted_at` or `deleted_at` actually have **writers** in service/route code! A schema column with zero writers is `"critical"` (NOT ready for erasure requests). |
| **4. Data Minimization & Retention TTL (Raw Webhooks / Logs / Sessions)** | Inspect raw ingestion tables (`inbound_events`, `webhook_logs`, `event_store`) and application logs. Do raw webhook payloads containing names, phone numbers, chat IDs, or message text sit in Postgres forever without a scheduled pruning/redaction job? Verify error serializers do not leak tokens/PII to stdout logs. |
| **5. Immutable Audit Logs (GDPR Art. 30/32 & SOC 2)** | Is there an append-only `audit_logs` table recording who read/exported/deleted PII, rotated secrets, changed RBAC roles, or created API keys? Are HTTP access logs emitted with `requestId`, actor, method, path, status, and latency? |
| **6. Data Residency & Cross-Border Transfers** | Check configured cloud region(s) in ADRs/IaC (e.g., `us-central1` vs `europe-west4`). Serving EU data subjects from US regions requires SCCs + Transfer Impact Assessment (TIA) or regional EU deployment. |

---

## 2. Reprocessing vs. Erasure Conflict Audit (`compliance.reprocessingRisks[]`)

Whenever a system stores raw inbound events/webhooks for debugging or replay (`inbound:reprocess`, DLQ replay, Kafka/SQS redrive), check these three failure modes:

1. **PII Resurrection Bug:** If a user requests erasure (redacting messages/contacts) while raw webhook payloads remain intact in `inbound_events` or a DLQ, running a reprocess command will **resurrect deleted personal data**!
   - *Required Design:* Erasure MUST also scrub/redact matching raw event payloads (marking e.g. `status = 'redacted'` excluded from replay) while retaining only non-PII deduplication keys (`channel_id`, `provider_event_id`, hash).
2. **Retention vs. Replay Window Trade-Off:** Define an explicit raw-payload TTL (e.g., 14–30 days for `processed`/`ignored` events) and document that events older than the TTL cannot be replayed from raw payloads.
3. **Operational Blast Radius of Replay CLIs:** Inspect replay CLI scripts for:
   - Missing `--dry-run` flag (operators cannot preview count before enqueuing).
   - Missing `--limit` / rate throttle (replaying 50k failed events at once can OOM a small Redis/Valkey instance under `noeviction` or flood downstream APIs).
   - Missing `--confirm-production` guard or over-privileged env loading (`loadEnv()` requiring full API secrets instead of `DATABASE_URL` only).

---

## 3. Customer Segment Eligibility Matrix (`compliance.customerReadiness[]`)

Give leadership an unambiguous go/no-go table across 4 market tiers:

1. **Early B2B Pilots (Non-Regulated SMBs / LATAM / US):** Typically `"ok"` once Phase 1 infra blockers close + honest pilot terms (no SLA guarantee).
2. **EU Customers (Strict GDPR) / California (CCPA):** `"warn"` or `"critical"` until DSAR export, Erasure/Redaction, raw-event TTL, DPA, Sub-processor list, and SCCs/EU region are in place.
3. **Mid-Market / Enterprise (SOC 2 / ISO 27001 Procurement):** `"critical"` until Regional HA (DB + Queue), immutable audit logs, OTel/SIEM, automated CI security scans, and formal environment separation exist.
4. **Regulated Verticals (Healthcare HIPAA, FinTech PCI-DSS):** `"critical"` (explicitly **DO NOT SERVE** at MVP stage — requires BAAs across cloud + LLM + messaging channels, CMEK/HSM, certified retention, and formal audits).

---

## 4. 8-Point B2B Contractual Protection Checklist (`compliance.contractualChecklist[]`)

Document the exact legal & technical clauses the team should put in contracts to stay safe:

1. **DPA (Data Processing Agreement — GDPR Art. 28):** Customer = Data Controller; your company = Data Processor.
2. **Public Sub-Processor List + Change Notice:** Explicitly list cloud host, auth provider (Google OAuth, etc.), messaging channels chosen by customer (Telegram/WhatsApp), and any managed LLM/AI providers.
3. **Honest SLA, RPO & RTO Alignment:** **NEVER promise 99.9% SLA** while running on shared-core/no-SLA DB tiers (`db-g1-small`), zonal DBs without failover, or single-node queues. State *"Best-effort / Pilot"* or price the HA tier explicitly.
4. **Third-Party Integration & Customer-Supplied Data Liability (Conditional):** When the product connects to customer-controlled channels, webhooks, APIs, or external AI/LLM keys (e.g., messaging channels, email providers, third-party SaaS integrations), state that the customer warrants legal opt-in/lawful basis for outbound contact and assumes responsibility for external keys/agents they connect.
5. **Data Retention & Backup Expiration Schedule:** Explicitly specify TTL for raw webhooks (e.g., 14–30d), post-termination deletion window (e.g., 30–60d), and that PITR backups expire automatically on their rolling schedule (e.g., 7–30d) rather than being edited retroactively.
6. **Security Incident / Breach Notification Window:** Commit to notifying confirmed breaches within 48–72 hours (GDPR Art. 33) with a designated security contact.
7. **SCCs (Standard Contractual Clauses) & Data Residency:** Attach EU SCCs + cloud provider's Data Transfer Addendum whenever EU personal data is processed in non-EU regions.
8. **Liability Cap & Fair-Use / Rate-Limiting Rights:** Cap liability (e.g., 12 months of fees) and reserve explicit technical right to throttle or suspend runaway API keys/agents threatening multi-tenant availability.
