# Pillar 4: Networking (ILB vs. ALB), IAM Separation & Risk Matrix

## 1. Internal Load Balancer (ILB) Decision Framework (`iamAndNetwork.ilbVerdict`)

Never add an Internal Load Balancer out of habit (extra cost + extra networking failure modes), and never omit one when internal HTTP/gRPC traffic requires it. Evaluate these exact criteria:

### You do NOT need an ILB when (`neededNow: false`):
- The backend is a modular monolith where API and Worker communicate **exclusively through private stateful stores** (e.g., DB outbox/NOTIFY + private Redis/Valkey via PSC / VPC peering).
- Databases and caches are already reached via private IP / managed auth proxy sidecars / Private Service Connect.
- Migrations and operator CLIs run as private serverless jobs inside the same VPC without listening on inbound HTTP ports.

### You DO need an ILB when (`neededNow: true` or listed under `whenNeeded[]`):
1. **Synchronous internal microservices:** Service A calls Service B over HTTP/gRPC inside the VPC (e.g., API calling an internal Agent Orchestrator, Billing Engine, or ML Inference service).
2. **Private Admin / Observability Plane:** Internal dashboards, admin APIs, or backoffice tools accessible only via corporate VPN, Tailscale, or Identity-Aware Proxy (IAP).
3. **Private Internal Clients / Agents:** First-party AI agents or batch runners inside your VPC calling the platform API without traversing the public internet.

---

## 2. Environment & Identity Separation Principles (`iamAndNetwork.separationPrinciples`)

Verify and document these four invariants:
1. **Hard Account/Project Isolation:** Separate cloud project/AWS account/Azure subscription per environment (`staging` vs `prod`) — isolating IAM blast radius, KMS keys, Secret Manager, billing, and quotas. Never share a single KMS key across environments.
2. **Keyless CI/CD (OIDC / WIF):** GitHub Actions / GitLab CI authenticates via Workload Identity Federation (scoped to exact repo + branch/environment), with **zero long-lived JSON keys or static IAM access keys**.
3. **Pinned Secret Versions & Clean IaC State:** Runtime workloads reference **pinned secret versions** (never `:latest` floating surprises). Terraform creates secret shells and IAM bindings, **never storing secret plaintext values inside `tfstate`**.
4. **Edge Ingress Lock-Down:** Lock compute ingress to `internal-and-cloud-load-balancing` and disable default public preview URLs (`--no-default-url`) so no attacker can bypass WAF / Cloud Armor / ALB.

---

## 3. Least-Privilege Identity Matrix (`iamAndNetwork.serviceAccounts[]`)

**Rule:** Never share one broad runtime identity across distinct workloads (API, Workers, Lambdas, Microservices, Migrations, Operator CLIs, and CI/CD). Match the identity topology to the project's actual architecture (e.g., per-function IAM Roles in AWS Serverless, per-service IRSA/Workload Identity in Kubernetes, or per-process Service Accounts in a modular monolith) and ALWAYS document **`mustNotHave`**.

Example baseline for a modular monolith + async worker (adapt to your workload roles):

| Role | Typical Identity Name | Allowed Roles / Secrets | `mustNotHave` (Hard Boundary) |
| --- | --- | --- | --- |
| **HTTP API** | `<proj>-api-sa` | DB client (app user), KMS encrypt/decrypt (env key only), Auth/OAuth secrets, logging/trace | Queue/Redis access (if API doesn't touch broker), DB DDL/migration privileges, IaC state bucket. |
| **Background Worker** | `<proj>-worker-sa` | DB client (app user), KMS decrypt-only (if decrypting tokens), Queue/Valkey credentials, logging/trace | Auth/OAuth secrets (`AUTH_SECRET`, `GOOGLE_CLIENT_SECRET`), KMS encrypt/rotate permissions, DB DDL. |
| **Schema Migrator** | `<proj>-migrate-sa` | DB client (migrator/DDL user), ONLY `DATABASE_URL` | KMS access, Auth secrets, OAuth secrets, Queue/Valkey access. |
| **Operator CLIs** | `<proj>-cli-sa` | DB client (app user), ONLY `DATABASE_URL` (verify CLI doesn't load full API env!) | KMS access, Auth/OAuth secrets, DB DDL. |
| **CI/CD Deployer** | `<proj>-deploy-wif-sa` | Artifact Registry writer, Compute deployer, scoped `serviceAccountUser` on runtime SAs | `roles/owner`, Secret Manager payload read, Cloud SQL data access, KMS encrypt/decrypt. |

---

## 4. Strict Severity Rubric (`findings[]`)

Every finding MUST link to affected `nodeIds`, cite exact `file:line`, and follow this deterministic severity scale:

| Severity | Definition | Examples |
| --- | --- | --- |
| **`critical`** | Immediate production blocker, active runtime breakage, auth/secret bypass, or data-loss/SIGKILL crash on live traffic. | Missing KMS blocking `NODE_ENV=production` (forcing `development` in staging); missing `/webhooks/` proxy route returning 405; proxy buffering/60s timeout breaking SSE; shutdown hanging past cloud `SIGKILL` grace period. |
| **`high`** | Exploitable abuse surface, rolling-deploy outage risk, cross-repo architectural contradiction, or full-stack SPOF threatening SLA. | Hardcoded DB pool overflowing `max_connections` on rolling deploy; same-origin vs cross-subdomain auth mismatch; zero rate limiting on public webhooks (DB hit per 401); missing CSP/HSTS/`secureHeaders()`; single-instance SPOF across all tiers. |
| **`medium`** | Operational blind spot, hygiene/privacy risk, or CI/CD gap that slows incident recovery or lets regressions slip through. | Static `/health` with no DB `/ready` probe; Dockerfile/Nginx not built or tested in CI; missing OTel/metrics/HTTP access logs; indefinite raw PII retention in webhook tables; network round-trips inside DB transactions; missing Dependabot for Docker digests. |
| **`low`** | Defense-in-depth hardening, build cache inefficiency, or minor DevEx trap. | Unsafe build-arg default (`demo` mode); CLIs requiring full API env instead of `DATABASE_URL`; unguarded unlock in `finally`; broad Docker build context invalidating cache; bloated image size. |

---

## 5. Pre-Production Checklist (`checklist[]`)

Convert the highest-priority findings + ADR prerequisites + privacy/compliance blockers into 10–15 concise, checkable tasks with canonical `priority` (`"critical" | "high" | "medium" | "low"`) and localized display `tag` (e.g., `"Critical"`/`"High"`/`"Medium"` or `"Crítico"`/`"Alto"`/`"Medio"`), ordered from **Phase 1 (Launch Blockers)** → **Phase 2 (Operational Stability)** → **Phase 3 (Scale/Compliance)**.
