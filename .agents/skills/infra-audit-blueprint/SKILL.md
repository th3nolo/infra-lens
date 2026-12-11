---
name: infra-audit-blueprint
description: >-
  Deep-dive, project-agnostic and cloud-agnostic infrastructure engineering audit
  blueprint for populating an Infra Studio spec (infra-spec.json). Use whenever an
  agent or engineer needs step-by-step instructions to audit any codebase across
  all 6 pillars: Topology and orthogonal SVG layout, polymorphic Capacity and Cost
  modeling with horizontal scaling stages and load/chaos tests, Multi-Cloud and
  Scale-to-Zero trade-offs, Networking/IAM/Service Accounts and Risk Matrix,
  Data Protection/Privacy/Reprocessing/Contracts, and Self-Hosted Playbooks,
  ADR Diffs, Jira/Linear Tickets, and Markdown/CLI/MCP verification.
---

# Infrastructure Audit Blueprint (Project- & Cloud-Agnostic Runbook)

Use this skill together with [`infra-lens-onboarding`](../infra-lens-onboarding/SKILL.md) to conduct a **senior infrastructure engineer audit** of **any** software project (serverless FaaS, managed containers, Kubernetes microservices, monoliths, or self-hosted VPS/bare-metal) and produce a complete, evidence-backed `infra-spec.json` (`schemaVersion: "2.1.0"`, `locale: "en" | "es"`).

## Non-Negotiable Audit Standards

1. **Codebase Evidence Over Guesswork:** Every finding, node note, compliance gap, and capacity limit MUST cite exact `path/to/file:line-range` verified directly from source code, Dockerfiles, reverse-proxy configs, IaC (Terraform/CDK/SAM/Bicep/Pulumi/Helm), CI workflows, migrations, or ADRs.
2. **Archetype-Driven Scope (Never Force Irrelevant Patterns):** Detect the project's actual archetype first:
   - *Self-Hosted / VPS → Managed Cloud*: model `current`, `current_hardened` (low-cost hardened step), `planned`, and `recommended`, and populate `selfHosted`.
   - *100% Cloud-Native (AWS Serverless / Lambda / Managed K8s / Cloud PaaS)*: omit `current_hardened` unless bare-metal is on the roadmap, and set `selfHosted.notApplicable` with a clear reason.
   - *Internal / Non-PII Systems*: set `compliance.notApplicable` with a clear reason instead of fabricating GDPR items.
3. **Cross-Repo Contract Verification:** When a project spans multiple repositories or services, explicitly check for cross-repo mismatches (proxy missing webhook/gRPC routes, streaming buffering/timeouts, cookie vs CORS assumptions, OpenAPI/proto drift, branch lag).
4. **Brutal Honesty on SPOFs, SLA & Scale-to-Zero:** Flag every single point of failure and warn whenever contractual SLAs exceed the underlying datastore/compute tier.
5. **Zero Visual Overlap & Offline Standalone Fidelity:** Every topology map (both top-level L2 `environments` and child L3/L4 `views`) MUST pass `validate-spec.mjs --strict` (zero node overlaps, zero label collisions, zero Liang-Barsky edge segments crossing intermediate nodes, zero `childViewId` cycles, valid `flowSteps`, and zero external CDN dependencies).

---

## Audit Execution Order (6 Pillars)

Read each reference guide just-in-time as you audit that domain:

### Pillar 1 — Codebase Discovery & Topology Classification
Read: **[`01-topology-and-visual-rules.md`](./references/01-topology-and-visual-rules.md)**
- Inspect all repos (manifests for Node/TS, Python, Go, .NET, Java, Rust; Dockerfiles/Compose; Nginx/Traefik/Caddy/Envoy/API GW; Terraform/CDK/SAM/Bicep/Pulumi/Helm; CI/CD).
- Classify components into clear visual zones (typically Edge/Clients, Compute/Services, Data/Messaging/Security) with explicit orthogonal `pts` waypoints and `(lx, ly)` label coordinates. For >12 microservices, expand `viewBox` height cleanly (the Studio supports interactive zoom/pan).
- For core services (API, Worker, Auth, Billing, etc.), model **C4 Level 3 `views`** linked via `childViewId` (marking upstream/downstream boundary dependencies with `external: true`) and author **numbered `flowSteps`** tracing critical user/async journeys across L2 → L3.

### Pillar 2 — Polymorphic Capacity Math, Cost Modeling, Stateless/Stateful & Scaling
Read: **[`02-capacity-scaling-and-math.md`](./references/02-capacity-scaling-and-math.md)**
- Choose the matching `capacityModel.kind`:
  - `"connection-pool"` for relational DB workloads (PostgreSQL, MySQL, SQL Server, Oracle) using rolling-deploy pool math.
  - `"serverless-concurrency"` for FaaS + NoSQL/Queue stacks (Lambda + DynamoDB + SQS, Azure Functions).
  - `"k8s-replicas"` for Kubernetes clusters (EKS/GKE/AKS pods, vCPU requests, `maxSurge` vs node pool ceiling).
  - `"custom"` for specialized streaming/GPU/analytics ceilings.
- Choose `costModel`: declarative `mode: "formula"` (`dimensions[]` + `lineItems[]`) for serverless/K8s/custom stacks, or spec-driven `managed` compute+DB+queue model with explicit labels/rates.
- Classify every component in `scaling.statelessMatrix` using canonical `statefulness: "stateless" | "nearly-stateless" | "stateful"`.
- Author 3–4 progressive horizontal scaling stages and 3–5 falsifiable capacity/chaos tests targeting the project's actual bottlenecks.

### Pillar 3 — Multi-Cloud & Honest Scale-to-Zero Analysis
Read: **[`03-multicloud-and-scale-to-zero.md`](./references/03-multicloud-and-scale-to-zero.md)**
- Evaluate what **CAN** scale to zero vs. what **CANNOT** scale to zero in production.
- Compare at least 2–4 relevant hosting options objectively (e.g., AWS, GCP, Azure, Hetzner/Fly/Coolify/OCI/Vercel) using `providers[].database` and `providers[].queue` (no technology-specific column lock-in).

### Pillar 4 — Networking (ILB vs. ALB), IAM Identities & Risk Matrix
Read: **[`04-iam-ilb-and-risk-matrix.md`](./references/04-iam-ilb-and-risk-matrix.md)**
- Answer explicitly: **Do we need an Internal Load Balancer / Service Mesh (ILB) today, and what exact triggers will require one later?**
- Define environment separation principles (separate cloud accounts/projects, keyless OIDC/WIF CI/CD, pinned secret versions).
- Design least-privilege runtime identities (`serviceAccounts[]` / IAM roles / Managed Identities) matching the project's actual workloads (monolith roles, per-Lambda roles, per-microservice IRSA/Workload Identity), explicitly documenting **`mustNotHave`** boundaries.
- Classify all discovered issues into `findings[]` (`critical`/`high`/`medium`/`low`), linking `nodeIds`, exact `file:line`, `impact`, and `fix`, plus `checklist[]` with canonical `priority`.

### Pillar 5 — Data Protection, Privacy/GDPR, Reprocessing & Contractual Safety
Read: **[`05-gdpr-data-reprocessing-contracts.md`](./references/05-gdpr-data-reprocessing-contracts.md)**
- If the system stores or processes PII/customer data: audit multi-tenant isolation, KMS/encryption, DSAR export, Right to Erasure/Redaction, raw event/webhook retention TTL, immutable audit logs, and data residency (`category` enum on each scorecard row); analyze replay/reprocessing vs. erasure conflicts; build Customer Segment Readiness (with explicit `badge`) and B2B Contractual Safeguards (tailored to the product's actual channels/integrations).
- If the system is strictly internal with zero PII: set `compliance.notApplicable` with a clear technical explanation.

### Pillar 6 — Self-Hosted Playbook, ADR Diffs, Issue-Tracker Tickets & Validation Gate
Read: **[`06-self-hosted-observability-and-tickets.md`](./references/06-self-hosted-observability-and-tickets.md)**
1. If self-hosted/VPS/Coolify/bare-metal is relevant: populate `selfHosted` (zero-open-port ingress trade-offs, add-on observability/backups, bare-metal hardening, phased cloud graduation triggers). Otherwise set `selfHosted.notApplicable`.
2. Populate `decisionRationale[]` documenting why each recommended architectural change was chosen, hybrid nuances, and explicit trade-offs.
3. Set `project.issuePrefix` and `project.primaryAdr` for component-linked Jira CSV, Linear CSV, and Markdown ticket generation (`infra-lens tickets`).
4. Write concise executive `markdownSections[]` (do not duplicate tables already appended by `exportMarkdown`).
5. Run the strict validation gate:
   ```bash
   node .agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs infra-lens/specs/<project-id>.json --strict
   ```
6. Build offline standalone Studio HTML, Markdown report, and `mcpfs` materialized directory (`build-ui`, `export-md`, `materialize`) and verify CLI + MCP stdio.
