# Pillar 2: Polymorphic Capacity Math, Cost Granularity, Stateless/Stateful & Scaling

## 1. Choose the Right `capacityModel.kind` for Your Architecture

Never force SQL connection-pool math onto a serverless NoSQL stack or a 15-service Kubernetes cluster. Pick the `capacityModel.kind` that matches the real bottleneck in code:

- **`"connection-pool"`** (PostgreSQL, MySQL, SQL Server, Oracle): Use the rolling-deploy peak formula below.
- **`"serverless-concurrency"`** (AWS Lambda + DynamoDB + SQS, Azure Functions): Model peak concurrent executions `ceil(rps * (avgDurationMs / 1000) * burstFactor) + queueWorkers` against account/reserved concurrency quotas and downstream RCU/WCU throttling.
- **`"k8s-replicas"`** (Kubernetes / EKS / GKE / AKS microservices): Model `(steadyPods + ceil(steadyPods * surgePct / 100)) * cpuPerPod` where `steadyPods = serviceCount * replicasPerService` against node pool allocatable vCPU + PodDisruptionBudget headroom.
- **`"custom"`**: Model specialized ceilings (GPU workers, Kafka partition consumers, rate-limited upstream APIs).

### Relational DB Rolling-Deploy Peak Formula (`kind: "connection-pool"`)
Check the deployment strategy and observed overlap between revisions. For a pooled application, let M represent the number of concurrent fleets in the model. Include a job pool only if it can run during that window.

$$\text{Peak App Connections} = M \times \bigl(N_{\text{api}} \times (P_{\text{api}} + L_{\text{api}}) + N_{\text{worker}} \times P_{\text{worker}}\bigr) + P_{\text{job}}$$

The model uses these inputs.

- $M$ is `rollingMultiplier`. A value of 2 assumes a full second fleet.
- $N_{\text{api}}$ = max concurrent API instances (`max-instances` / HPA max).
- $P_{\text{api}}$ = per-instance API pool size (`MAX_CONNECTIONS`).
- $L_{\text{api}}$ = dedicated non-pooled connections per API instance (e.g., `1` for PostgreSQL `LISTEN/NOTIFY` or replication slots; `0` if none).
- $N_{\text{worker}}$, $P_{\text{worker}}$ = worker replicas and pool size.
- $P_{\text{job}}$ = migration or CLI job pool size.
- `adminReserve` is subtracted from the hard limit to find usable capacity. Cite the provider or operator policy. The example reserves five connections. Do not add the reserve to peak demand again.

### Audit Checks for DB Resilience
- Is pool size hardcoded or env-configurable (`DB_MAX_CONNECTIONS`)?
- Are `statement_timeout`, `lock_timeout`, and `idle_in_transaction_session_timeout` enforced at the pool/session level (not just on selected writes)?
- Are network calls made inside an open transaction? Record the workload, measured duration and effect on the pool. Check the selected deployment before assigning priority.
- Does `pg_advisory_lock` (or migration locking) have a `lock_timeout` and safe error handling on unlock?

---

## 2. Granular Cost Modeling & Unit Economics

Choose a cost model that fits the billable units. The CLI, MCP and Studio use the same pricing functions.

- **Declarative Formula Mode (`costModel.mode = "formula"`):** Ideal for AWS Lambda/DynamoDB/SQS, Kubernetes clusters, or usage-metered stacks. Define `dimensions[]` (sliders/toggles/selects), `lineItems[]` (declarative pricing formulas), `unitMetric` (e.g., `$/1M reqs`, `$/service`, `$/1k MAU`), and `scenarios[]`.
- **Managed Compute + DB + Queue Mode:** Ideal for container PaaS + managed relational DB + broker stacks. Put all cloud labels (`labels.*`), storage/backup rates (`storageGbRateUsd`, `backupGbRateUsd`), and `scenarios[]` directly in `costModel` (in `spec.locale`, English or Spanish) for the relevant scenarios. Only assign a provider tier when the agreement is known. See [prices and availability](../../../../docs/assessment-evidence.md).

### Key Cost Inflection Points to Verify
- **Serverless Request-Based vs. Instance-Based Billing (when applicable):** For long-lived streams (SSE, WebSockets, gRPC) on request-billed PaaS (e.g., Cloud Run), compute the monthly active-hour threshold where instance-based billing becomes cheaper (`activeBillingThresholdHours`; set `0` if not applicable).
- **Concurrency & Throughput Tuning:** Check container/function concurrency caps, NAT Gateway / cross-AZ data transfer fees, and log ingestion costs.
- **Unit Economics:** Surface `Monthly Total / Primary Business Unit` (`$/org`, `$/1M reqs`, `$/tenant`, `$/service`) so margin impact is immediately visible.

---

## 3. Stateless vs. Stateful Matrix (`scaling.statelessMatrix`)

Audit every runtime component and set the canonical `statefulness` enum (`"stateless" | "nearly-stateless" | "stateful"`) alongside a clear `classification` label (in the spec's language, English or Spanish):

- **`statefulness: "stateless"`** (`Stateless`) — Zero local state; can scale to `N` instances or `0` immediately.
- **`statefulness: "nearly-stateless"`** (`Nearly Stateless` / `Casi Stateless`) — Mostly stateless, *except* for specific in-memory state (in-memory rate limiters, SSE counters, local caches, dedicated `LISTEN` sockets).
- **`statefulness: "stateful"`** (`Stateful`) — Persistent data store, broker, or session authority (SQL DB, Redis/Valkey, Kafka, local disk volumes).

For every row, state the exact `stateHeld`, `horizontalReady` status, and `blocker` citing the code/doc reference.

---

## 4. Scaling decisions (`scaling.stages`)

Include a stage when a workload or bottleneck justifies it. This illustrative application has four possible phases.

| Stage | Scope | What to Specify |
| --- | --- | --- |
| **E0 — MVP Baseline** | Early pilots (e.g., 1–10 orgs) | Exact minimum topology + Phase 1 blockers that must close before real traffic. |
| **E1 — Horizontal API** | Growing active users (10–100 orgs) | How to lift `max-instances=1`: externalize in-memory counters/rate limits to Redis/Valkey, add managed connection pooling (PgBouncer / RDS Proxy), enable DB Regional HA, remove external HTTP calls from DB transactions. |
| **E2 — Horizontal Workers & Decoupled Bus** | High event volume (100–1k orgs) | How to scale workers past `concurrency=1` (e.g., per-entity sharded queues, partition keys, or group concurrency), when to migrate pub-sub off DB (`LISTEN/NOTIFY` → Valkey Pub/Sub / NATS / Cloud Pub/Sub), and object storage offloading for attachments/blobs. |
| **E3 — Multi-Region / Enterprise Scale** | Large scale (1k+ orgs / regulated) | Read replicas, cluster/HA brokers, separating high-volume analytics/telemetry (ClickHouse/BigQuery) from OLTP DB, and regional data residency deployments (US / EU). |

---

## 5. Test plans (`scaling.capacityTests`)

Choose checks for the intended workload. Give each an `id`, `name`, `goal` and `threshold`. Optionally name a `tool`. A threshold alone describes a plan. Record measured runs separately. For an estimated limit, record units, workload, conditions and the derivation. Count shared resources once and distinguish a configured budget from its effective cap. See the [structured examples](../../../../docs/assessment-evidence.md#capacity-tests-and-estimates). The following are examples for a service with a queue.

- **`CT-1` (Edge & Ingress Flood):** Burst valid + invalid requests/webhooks (especially unauthenticated 401 paths that might hit the DB!) to measure pool saturation and verify WAF/rate-limiter cutoff.
- **`CT-2` (Long-Lived Connections / Streaming Fan-Out):** Ramp concurrent SSE/WebSockets (`100 → 500 → 1000`), verify proxy/ALB does not buffer, verify concurrency cap, and test `SIGTERM` drain time (< cloud grace period).
- **`CT-3` (Database Lock / Contention Benchmark):** Stress the hottest write/notification path (e.g., `LISTEN/NOTIFY` commit lock, advisory locks, hot conversation/order rows) and monitor DB lock waits / notification queue usage.
- **`CT-4` (Queue Memory Ceiling & Downstream 429 Backpressure):** Simulate external API `429 Too Many Requests` / outages under burst load to verify queue memory stays below eviction/OOM limits (`noeviction`) and zero duplicate external side effects occur.
- **`CT-5` (Chaos: Rolling Deploy + Broker Restart Under Load):** Trigger simultaneous API + Worker rolling deploy + forced cache/broker restart in an isolated rehearsal environment with representative traffic; assert 0 dropped messages, peak DB connections < 80%, and automatic recovery via outbox/retry sweep.
