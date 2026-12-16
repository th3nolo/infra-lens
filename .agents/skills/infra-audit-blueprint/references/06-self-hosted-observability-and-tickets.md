# Pillar 6: Self-Hosted / Bare-Metal Playbook, Observability Add-Ons & Issue-Tracker Integration

Use this guide whenever a project currently runs (or considers running) on **Coolify, Docker Compose on a VPS, or self-owned physical bare-metal servers**, and whenever connecting infrastructure findings & ADR diffs to **Jira, Linear, or GitHub Issues**.

> **100% Cloud-Native Projects (AWS Serverless / Managed K8s / Cloud PaaS):** If self-hosting is not used or planned, set `selfHosted.notApplicable` with a brief explanation (e.g. *"AWS Lambda + DynamoDB serverless architecture — bare-metal playbook not applicable"*). `validate-spec.mjs --strict` accepts `notApplicable` cleanly. Use Section 5 when there is actionable work to export.

---

## 1. Secure Ingress for Own Servers / Bare-Metal (`selfHosted.ingressOptions[]`)

First establish whether public ingress is part of this deployment. Determine who needs access and which entry point is responsible. Document the proposed route, trust boundary, administrative access and recovery path. Verify any limits against the selected product version and plan.

| Candidate | What to verify |
| --- | --- |
| Outbound tunnel such as Cloudflare Tunnel | Supported protocols, proxy timeouts, body limits, origin reachability, plan terms and an outage fallback |
| A private network such as Tailscale or WireGuard | Which operators and devices can reach administrative services and how those permissions are revoked |
| A reverse proxy such as Traefik or Caddy | Intended public listeners, internal-only dependencies, certificate renewal and upstream health checks |

---

## 2. Self-Hosted Add-On Services (`selfHosted.addOnServices[]`)

Account for host memory, CPU, disk, retention, off-site storage and the operator's time. Evaluate a companion service when it addresses a specific requirement.

- **Monitoring** can combine a local health check, an independent external check and a workload signal. Confirm the latest data or completed work alongside process health.
- **Logs, metrics and traces** can use a lightweight viewer or a collector and indexed backend. Measure their peak resource use at the planned ingestion rate and retention. Specify limits and test behavior under contention.
- **Queue visibility** should cover completed work, backlog and age. Limit access to dashboards and operational data.
- **Recovery** should reflect the required history and restoration window. Verify an isolated restore against integrity checks and the agreed deadline.
- **Secret management** can use an existing service or a managed key store. Establish scope, recovery, rotation and actual fees for the selected deployment.

---

## 3. Bare-Metal / Own-Server Hardening Checklist (`selfHosted.bareMetalChecklist[]`)

For an owned host or VPS, identify which of these decisions belong to the operator. Reference the applicable policy and measured requirements.
1. **Zero Public DB/Cache Bindings:** Never bind DB or queue ports to `0.0.0.0`; lock SSH to Tailscale/keys.
2. **Container Resource Limits (`mem_limit` / `cpus`):** Protect the primary database from noisy-neighbor OOM kills.
3. **Log retention.** Derive size and retention limits from measured log volume, other disk users and required history. Verify rotation and free space after the change.
4. **Power and storage.** Identify who provides power continuity, safe shutdown and disk recovery. Verify recovery under the intended failure conditions.
5. **Patching.** State maintenance ownership, a supported update path, backup arrangements and rollback checks.
6. **Off-Box Monitoring:** Never rely solely on monitoring running inside the same host it watches.

---

## 4. When to change hosting (`selfHosted.graduationTriggers[]`)

Describe each justified transition with a phase, a condition and an action. Examples include a sustained capacity limit, a recovery objective the current host failed to meet, or an operational cost that exceeds a comparable managed option. Document the reason to retain the current host when it meets the requirements.

For a proposed migration, identify what can be reused and what must change. Compare image compatibility, data formats, key access, network paths and DNS. Record a rehearsal result and a rollback procedure before claiming a cutover time. Check provider coverage for each selected component separately.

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
