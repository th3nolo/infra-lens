# Pillar 6: Self-Hosted / Bare-Metal Playbook, Observability Add-Ons & Issue-Tracker Integration

Use this guide whenever a project currently runs (or considers running) on **Coolify, Docker Compose on a VPS, or self-owned physical bare-metal servers**, and whenever connecting infrastructure findings & ADR diffs to **Jira, Linear, or GitHub Issues**.

> **100% Cloud-Native Projects (AWS Serverless / Managed K8s / Cloud PaaS):** If self-hosting is not used or planned, set `selfHosted.notApplicable` with a brief explanation (e.g. *"AWS Lambda + DynamoDB serverless architecture — bare-metal playbook not applicable"*). `validate-spec.mjs --strict` accepts `notApplicable` cleanly. Still complete **Section 5 (Jira/Linear Tickets)** and `decisionRationale[]`.

---

## 1. Secure Ingress for Own Servers / Bare-Metal (`selfHosted.ingressOptions[]`)

Always evaluate how public HTTP/HTTPS traffic reaches the server — **never recommend opening raw database/admin ports to the internet**:

| Pattern | Inbound Ports | Best Use Case | Mandatory Caveats to Check |
| --- | --- | --- | --- |
| **Cloudflare Tunnel (`cloudflared`)** | **0 open inbound ports** (outbound QUIC/HTTPS only) | Own physical servers, office/home-lab hardware, CGNAT/dynamic IP, or Coolify VPS wanting free WAF/DDoS/Rate-Limiting (`$0`) instead of paid cloud WAF (`$12+/mo`). | Free/Pro proxy enforces a **100-second idle HTTP timeout** (ensure SSE/WebSocket heartbeats are `< 30s`, e.g., 25s) and a 100 MB body upload limit. |
| **Tailscale / WireGuard Mesh** | **0 public ports** | Private admin plane: Coolify UI, Grafana, Dozzle, Bull Board, pgAdmin, SSH. Never expose observability/queue UIs publicly. | Internal team access only; pair with Cloudflare Tunnel for public users/webhooks. |
| **Direct Public IP + Reverse Proxy (Traefik/Caddy) + UFW** | TCP `80` / `443` only | Hardened cloud VPS (Hetzner/DO/OVH) requiring >100 MB uploads or zero proxy middleman. | Origin IP exposed to DDoS; enforce UFW/nftables, SSH key-only behind Tailscale, fail2ban, and strict `127.0.0.1`/Docker-internal binding for DB (`5432`/`3306`) and Redis/Valkey (`6379`). |

---

## 2. Self-Hosted Add-On Services (`selfHosted.addOnServices[]`)

Because self-hosted platforms (Coolify/Docker/K3s) allow spinning up companion services on the same internal network at `$0` SaaS cost, recommend a **tiered observability & operations stack** matched to server RAM:

1. **Lightweight Tier (~150 MB RAM total — always start here):**
   - **Uptime Kuma** (HTTP `/health` + `/ready` + TLS expiry + Telegram/Slack alerts) + **1 external off-box ping monitor** (BetterStack / Healthchecks.io free) so you get alerted if the entire server or power fails.
   - **Dozzle** (live structured container log viewer without heavy indexing).
2. **Full OTel Tier (1–2 GB RAM — enable once traffic grows):**
   - **Grafana LGTM** (Loki + Prometheus + Tempo + Grafana) or **SigNoz** + **cAdvisor** for host CPU/RAM/disk/socket visibility.
   - **Important:** Always set strict Docker memory limits on observability containers so they can never trigger the Linux OOM-killer against the primary database.
3. **Queue & Error Visibility:**
   - **Bull Board** (for BullMQ/Redis) or equivalent queue dashboard + **GlitchTip** (lightweight Sentry-compatible error tracker), locked behind Tailscale or Cloudflare Access.
4. **Encrypted Off-Site Backups (Mandatory 3-2-1 Rule):**
   - Scheduled DB dumps (`pg_dump` / `pgBackRest` / `mysqldump`) + **Restic** encrypted snapshots shipped off-box to **Cloudflare R2, Backblaze B2, or GCS/S3**, plus a monthly restore drill into a clean container.
5. **Secrets / KMS:**
   - **Infisical** or **OpenBao/Vault** if staying self-hosted long-term — OR call managed **Cloud KMS / AWS KMS (~$1/mo)** directly over HTTPS even from Coolify so production secret enforcement works immediately.

---

## 3. Bare-Metal / Own-Server Hardening Checklist (`selfHosted.bareMetalChecklist[]`)

Always audit these 6 operational realities when running on physical/owned hardware or raw VPS:
1. **Zero Public DB/Cache Bindings:** Never bind DB or queue ports to `0.0.0.0`; lock SSH to Tailscale/keys.
2. **Container Resource Limits (`mem_limit` / `cpus`):** Protect the primary database from noisy-neighbor OOM kills.
3. **Docker Log Rotation (`daemon.json`):** Enforce `max-size: "10m"`, `max-file: "3"` so JSON logs never fill root disk and corrupt Postgres WAL or block Valkey AOF.
4. **Power, Storage & ISP (Physical Hardware):** Require UPS with graceful shutdown (`NUT`/`apcupsd`) to prevent WAL corruption on power loss, RAID-1/ZFS + SMART disk alerts, and thermal monitoring.
5. **OS Patching & GitOps:** Enable `unattended-upgrades`, version-control all compose/proxy configs, and run monthly restore drills.
6. **Off-Box Monitoring:** Never rely solely on monitoring running inside the same host it watches.

---

## 4. Phased Cost Trade-Offs, Cloud Graduation & Zero-Waste Transition (`selfHosted.graduationTriggers[]`)

Document explicit, quantitative triggers for **when to keep `$0` self-hosted tools vs. when to pay for managed cloud & WAF (e.g., Cloud Armor `~$12/mo`)**, AND verify that transitioning between stages requires **no throwaway work**:
- **Phase A (Bootstrap / Internal Pilots — `current_hardened`):** Self-hosted Coolify/VPS + Cloudflare Tunnel Free WAF (`$0`) + off-site backups (R2/B2) + lightweight private observability (Tailscale + Uptime Kuma/Dozzle) + managed Cloud KMS (`~$1/mo`) so `NODE_ENV=production` is active immediately.
- **Phase B (First Paying Customers with SLA — `recommended`):** Graduate to managed cloud compute + managed DB with SLA + Unified ALB (use `infra-lens diff --from <current_hardened> --to recommended` to list exact removed/modified/added nodes).
  - **Zero-Waste Invariant Check:** Verify that Phase A → Phase B reuses the **same Docker image**, the **same KMS key** (zero secret re-encryption), the **same DB schema/migrations**, and the **same frontend origin contract** — so migration is purely IaC (Terraform) + a brief DB dump/DMS cutover + DNS flip.
- **Phase C (Public High-Risk Endpoints / Enterprise / GDPR):** Enable paid cloud WAF/Cloud Armor (`~$12/mo` if DNS points directly to ALB without Cloudflare Proxy), Regional HA DB, HA cache/queue, and multi-instance API.

---

For any operational step, supply the intended component and version, prerequisites, action, expected outcome, verification method and rollback for disruptive changes. Use the [offline operational contract](../../../../docs/assessment-evidence.md#operational-guidance) to distinguish proposed inputs, static checks and a successful observation. An endpoint may serve stale data. A live worker can fail to advance with pending work. Check the promised outcome.

## 5. Connecting Findings & ADR Diffs to Jira / Linear (`infra-lens tickets`)

Set an optional project prefix. Describe the intended action with [structured work and checks](../../../../docs/assessment-evidence.md#work-for-operators-maintainers-and-reviewers). Choose a responsible role independently of priority.

```bash
# Export actionable work to local files
node infra-lens/bin/infra-lens.mjs tickets --spec infra-lens/specs/<project>.json --format jira-csv --out jira-tickets.csv
node infra-lens/bin/infra-lens.mjs tickets --spec infra-lens/specs/<project>.json --format linear-csv --out linear-tickets.csv

# Scoped strictly to an environment migration diff (e.g. Coolify -> Recommended GCP)
node infra-lens/bin/infra-lens.mjs tickets --spec infra-lens/specs/<project>.json --from coolify --to recommended --format md
```

Use `--owner operator`, `--scope upstream` or `--work-type review` to narrow the output. A critical operator check is a task. A reproduced defect can be a low-priority bug. Retain the evidence, environment, component and a testable outcome. Only add a decision record or infrastructure change when it applies. The `infra_tickets` tool and the Jira and Linear CSV resources produce local content for review.
