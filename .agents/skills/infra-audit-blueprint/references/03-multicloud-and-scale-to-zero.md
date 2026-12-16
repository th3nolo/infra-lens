# Pillar 3: Multi-Cloud Comparison & Honest Scale-to-Zero Analysis

## 1. The Scale-to-Zero Reality Check (`multicloud.scaleToZeroVerdict`)

Teams often choose serverless container platforms (Cloud Run, Azure Container Apps, Fly.io) expecting "scale to zero = near-zero bill." Audit every workload honestly and separate what **actually can** vs. **cannot** scale to zero in production:

### Typically CAN Scale to Zero
- **Pre-deploy migration jobs** and **operator CLIs** (Cloud Run Jobs, ECS One-off Tasks, ACA Jobs).
- **Ephemeral/non-prod Staging environments** outside business hours (when 15–60s cold starts are acceptable).
- **Static SPA frontends** served from Object Storage + CDN (GCS + Cloud CDN, S3 + CloudFront, Cloudflare Pages).
- **Pure asynchronous HTTP webhooks** ONLY when cold start + VPC attach + DB connect fits safely inside the webhook provider's timeout and no live client streams are held.

### Typically CANNOT Scale to Zero in Production
- **APIs holding live SSE / WebSockets / gRPC streams:** Even a single open browser tab keeps an instance continuously billed; CPU throttling on idle instances also breaks keep-alive DB pools (`pg.Pool`).
- **Services behind Direct VPC / Private DB with slow cold starts:** Cold starts can exceed 30–60s, causing webhook timeouts or dropped user sign-ins.
- **Continuous polling workers:** Any outbox relay (`poll every 1s`) or BullMQ/Celery/Sidekiq consumer holding persistent Redis/Valkey/RabbitMQ connections must remain `min=1` unless refactored to event-driven push queues (e.g., Cloud Tasks / SQS + Lambda / KEDA triggers).

Always include a concrete `tip` on the billing-mode crossover (e.g., when to flip from request-based to instance-based billing, or when reserved/committed use discounts pay off).

---

## 2. Multi-Cloud Matrix (`multicloud.providers[]`)

Document the selected deployment target. When a comparison is requested, set `reviewScope.compareProviders` and compare distinct options using the same workload, time period and operational constraints. The following targets are examples.

| Provider ID | Scope | Key Services to Map |
| --- | --- | --- |
| **`gcp`** | Google Cloud | Cloud Run Service / Worker Pools / Jobs, Cloud SQL, Memorystore (Valkey/Redis), Cloud KMS, Secret Manager, Global External ALB + Cloud Armor + GCS/CDN, Direct VPC Egress + PSC. |
| **`aws`** | Amazon Web Services | ECS Fargate / App Runner / Lambda (note 15m timeout & SSE/worker limits), RDS / Aurora Serverless v2 + **RDS Proxy**, ElastiCache Serverless for Valkey, AWS KMS, Secrets Manager, ALB + AWS WAF + CloudFront/S3 (watch NAT Gateway \$32+/mo cost!). |
| **`azure`** | Microsoft Azure | **Azure Container Apps (ACA) + KEDA** (best native event/queue scale-to-zero), Azure Database for PostgreSQL Flexible Server (built-in PgBouncer), Azure Managed Redis, Azure Key Vault, Front Door / App Gateway + Static Web Apps. |
| **`selfhosted`** | VPS + Coolify / Hetzner / Fly.io / Railway | Coolify on dedicated VPS or Fly.io Machines (sub-second wake), self-hosted DB or Neon/Supabase, self-hosted Valkey or Upstash (verify BullMQ blocking-command compatibility), external KMS/Vault, Cloudflare WAF/CDN. Explicitly call out the operational & compliance burden (patching, backups, failover, SOC 2) on small teams. |

### Required Fields per Provider
- `compute`, `scaleToZero`, `database` (legacy alias `postgres`), `queue`, `kms`, `edge`, `monthlyEst` (realistic USD/month range for comparable pilot workload), and `verdict` (clear recommendation tied to team size, existing cloud skills, and lock-in risk).
