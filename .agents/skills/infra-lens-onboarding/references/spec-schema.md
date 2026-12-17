# Canonical `infra-spec.json` Schema Contract (v2.3)

Every project audited with `infra-lens` is represented by a single portable JSON file (`infra-spec.json`). The offline visual Studio, Markdown exporter, UNIX CLI, local MCP server, and `mcpfs` resource catalog all execute the exact same pure core (`src/core.mjs`) over this contract. Older 2.x reports can still be read. The full example below lists available sections. Only include the ones in scope.

## Focused reviews

Use `reviewScope.role` to state the intended use. In `reviewScope.sections`, the keys are `topology`, `findings`, `capacityModel`, `costModel`, `scaling`, `multicloud`, `iamAndNetwork`, `compliance` and `selfHosted`. Use one of these states per section.

- `{"status":"assessed","evidence":"Job contract §4"}` requires the section data and a reference. An assessed `findings: []` records an actual review with no findings.
- `{"status":"inapplicable","reason":"The host owns deployment"}` explains an exclusion.
- `{"status":"unknown","reason":"No operator input yet"}` records a gap. Missing sections default to unknown.

Omit results for exclusions and gaps. An authored review may omit environments and their defaults if topology is explicitly excluded or unknown. Raw scans retain `detected`, coverage and provenance. Existing self-hosting and compliance exclusions can use their legacy `notApplicable` reason. Set `reviewScope.compareProviders: true` when a comparison is required. It needs at least two distinct provider IDs.

See the [library review](../../../../infra-lens/examples/library-review.json), [batch review](../../../../infra-lens/examples/batch-review.json) and [validation examples](../../../../docs/assessment-evidence.md). The latter cover `costModel.estimates`, `agreement`, `serviceObjective` and `measuredAvailability`. `project.costSummary` is historical narrative only.

## Top-Level Structure

```json
{
  "schemaVersion": "2.3.0",
  "specVersion": "2.3",
  "locale": "en",
  "project": {
    "id": "kebab-case-id",
    "name": "Human Project Name",
    "org": "Organization Name",
    "issuePrefix": "PROJ",
    "primaryAdr": "ADR 0001",
    "tagline": "One-sentence product summary",
    "subtitle": "Repo commits / versions / audit scope",
    "costSummary": "$X–Y/mo",
    "repos": [
      { "name": "service-or-repo", "head": "sha", "branchDiff": "optional", "stack": "Runtime + framework + DB" }
    ]
  },
  "defaultEnv": "primary-env-key",
  "defaultNode": "primary-node-id",
  "capacityModel": { "...": "Polymorphic: connection-pool | serverless-concurrency | k8s-replicas | custom" },
  "costModel": { "...": "Polymorphic: mode='formula' (declarative dimensions + lineItems) OR managed compute/db/queue" },
  "flowLabels": { "all": "All", "browser": "Client / Auth", "outbound": "Async / Queues" },
  "flowDescriptions": { "all": "Summary of full topology", "browser": "Request path", "outbound": "Async path" },
  "environments": { "<envKey>": { "...": "see below" } },
  "views": { "<viewId>": { "...": "Optional v2.1 C4 Level 3/4 child views (see below)" } },
  "flowSteps": { "<flowKey>": { "...": "Optional v2.1 numbered flow walkthroughs spanning L2 -> L3 (see below)" } },
  "findings": [ { "...": "see below" } ],
  "checklist": [ { "id": "CHK1", "label": "Actionable task", "tag": "Critical", "priority": "critical", "done": false } ],
  "scaling": { "statelessMatrix": [], "stages": [], "capacityTests": [] },
  "multicloud": { "scaleToZeroVerdict": {}, "providers": [] },
  "iamAndNetwork": { "ilbVerdict": {}, "separationPrinciples": [], "serviceAccounts": [] },
  "compliance": { "notApplicable": null, "gdprScorecard": [], "reprocessingRisks": [], "customerReadiness": [], "contractualChecklist": [] },
  "selfHosted": { "notApplicable": null, "ingressOptions": [], "addOnServices": [], "bareMetalChecklist": [], "graduationTriggers": [] },
  "decisionRationale": [ { "...": "see below" } ],
  "markdownSections": [ { "id": "sec-1", "title": "1. Section", "md": "Markdown body" } ]
}
```

## Polymorphic Capacity Model (`capacityModel`)

Replaces legacy `pgSimulatorDefaults` (legacy specs remain 100% supported via automatic adapter):

- **`kind: "connection-pool"`** (PostgreSQL, MySQL, SQL Server, Oracle):
  - `title`, `subtitle`, `unit` (`"connections"`), `rollingMultiplier` (example 2), `adminReserve` (example 5), `apiLabel`, `workerLabel`, `jobLabel`, `listenLabel` (optional)
  - `tiers[]`: `{ id, label, maxCapacity, computeUsd, sla, slaTier?: "unknown"|"none"|"zonal"|"regional", ha?: boolean }`
  - `current` / `recommended`: `{ tier, maxInstances, workerInstances, apiPool, workerPool, jobPool, listenConnectionsPerApi }`
- **`kind: "serverless-concurrency"`** (AWS Lambda, Azure Functions, Cloud Functions + DynamoDB/SQS):
  - `tiers[]`: `{ id, label, maxCapacity, sla, slaTier, ha }`
  - `current` / `recommended`: `{ tier, rps, avgDurationMs, burstFactor, queueWorkers }`
- **`kind: "k8s-replicas"`** (Kubernetes / EKS / GKE / AKS microservices):
  - `tiers[]`: `{ id, label, maxCapacity (vCPU), computeUsd, sla, slaTier, ha }`
  - `current` / `recommended`: `{ tier, serviceCount, replicasPerService, cpuPerPod, surgePct }`
- **`kind: "custom"`**:
  - `tiers[]`, `current` / `recommended`: `{ tier, demand, burstMultiplier }`

## Polymorphic Cost Model (`costModel`)

### Option A: Declarative Formula Mode (`mode: "formula"`) — Recommended for Serverless, K8s, Custom Stacks
```json
{
  "mode": "formula",
  "cloudName": "AWS Serverless",
  "currency": "USD",
  "subtitle": "Usage-metered Lambda + DynamoDB + SQS",
  "unitMetric": { "dimensionId": "millionsReq", "label": "1M reqs" },
  "dimensions": [
    { "id": "millionsReq", "label": "Monthly Requests (M)", "type": "slider", "min": 1, "max": 100, "step": 1, "default": 10, "unit": "M/mo" },
    { "id": "waf", "label": "AWS WAF", "type": "toggle", "default": true }
  ],
  "lineItems": [
    { "id": "lambda", "label": "AWS Lambda ({millionsReq}M req/mo)", "color": "var(--chart-2)", "terms": [{ "dimension": "millionsReq", "ratePerUnitUsd": 3.5 }] },
    { "id": "waf", "label": "AWS WAF", "color": "var(--chart-5)", "baseUsd": 15, "when": { "dimension": "waf", "truthy": true } }
  ],
  "scenarios": [
    { "id": "starter", "label": "Starter", "tier": "reserved-200", "millionsReq": 5, "waf": false }
  ]
}
```

### Option B: Managed Compute + Datastore + Queue Mode (Containers / PaaS + Managed DB)
The managed model reads component labels and rates from `costModel`. Set `linkInstanceCounts: true` only when API and worker counts are shared by the connection-pool model and fixed monthly billing. A deployment that bills for different quantities can leave this unset.
- Rates: `activeBillingThresholdHours` (`0` disables active-hour billing toggle), `apiIdleMonthlyUsd`, `apiActiveSlopeUsd`, `apiInstanceBillingMonthlyUsd`, `apiDoubleCpuMultiplier`, `workerHalfCpuMonthlyUsd`, `workerOneCpuMonthlyUsd`, `storageGbRateUsd`, `storageHaGbRateUsd`, `backupGbRateUsd`, `queueMonthlyUsd`, `queueHaMonthlyUsd`, `edgeMonthlyUsd`, `wafMonthlyUsd`, `frontendCdnMonthlyUsd`, `frontendContainerMonthlyUsd`, `securityMonthlyUsd`, `obsBaseMonthlyUsd`, `obsPerUnitMonthlyUsd`, `stagingZeroMonthlyUsd`, `stagingEnvMonthlyUsd`.
- `labels`: `dbName`, `apiName`, `workerName`, `queueBaseName`, `queueHaName`, `queueBaseOption`, `queueHaOption`, `edgeName`, `wafLabel`, `frontendCdnLabel`, `frontendCdnName`, `frontendContainerName`, `obsLabel`, `obsName`, `securityName`, `stagingLabel`, `stagingOffOption`, `unitMetricLabel`.
- `scenarios[]`: `{ id, label, tone? ("critical"), tier, apiInstances, apiCpu, workerInstances, workerVcpu, activeHours, storageGb, unitCount, queueMode, stagingMode, cdnFrontend, wafEnabled, observabilityEnabled }`.

## Canonical Enums & Section Contracts

### `environments.<envKey>`
- `name`, `shortName`, `bannerTone` (`"ok"|"warning"|"critical"|"error"`), `bannerText`, `viewBox` (e.g. `"0 0 1200 600"`, taller for 12+ microservices; auto-computed by `infra-lens layout` when omitted).
- `zones[]`: `{ x, y, w, h, label }` (auto-computed by `infra-lens layout` when omitted).
- `nodes[]`: `id`, `x`, `y`, `w`, `h` (optional during draft authoring — run `infra-lens layout` to compute deterministic coordinates before `--strict` validation), `zone?` (optional explicit zone label/group respected by `infra-lens layout`), `label` (`<= 26 chars`), `sub` (`<= 34 chars`), `badge` (`<= 26 chars`), `status` (`"ok"|"warn"|"critical"`), `repo` (any repo/service string), `role`, `tech`, `scaling`, `notes`, `files[]`, plus optional `v2.1` fields:
  - `childViewId?`: key inside `spec.views` (enables `⊞ N` drill-down badge, double-click zoom-in, Inspector button, and recursive Compare A ⇄ B internal diff).
  - `parentId?`: optional parent node identifier for hierarchical grouping.
- `edges[]`: `from`, `to`, `label` (`<= 28 chars`), `flows[]`, `tone?` (`"ok"|"warn"|"critical"|"error"|"primary"`), `dashed?`, `pts: [[x,y], ...]`, `lx`, `ly`, `labelPos?: [lx, ly]` (all optional during draft authoring — `infra-lens layout` routes edges orthogonally with Liang-Barsky obstacle avoidance and collision-free label placement). Segments must not cross intermediate nodes.
- Scanned edges retain `evidence` with `file`, `line`, `kind` (`build` or `manifest`) and `excerpt` (null by default), or `inferred: true` with a `reason`. Older specs may omit both. A node can carry `owner` and `ownerSource` for a recorded contact. See [impact evidence](../../../../infra-lens/README.md#trace-impact-with-evidence).

### `views.<viewId>` (Optional `v2.1` — C4 Level 3/4 Service Internals)
Allows arbitrary-depth hierarchical drill-down (validated recursively by `validate-spec.mjs --strict` with 3-color DFS cycle detection and Liang-Barsky crossing checks):
- `id`: view identifier (matches object key).
- `parentEnv`: parent top-level environment key (e.g., `"recommended"`).
- `parentNodeId`: node ID in the parent view/environment (e.g., `"api"`).
- `title`, `subtitle?`, `level` (`"L3"`, `"L4"`, etc.), `bannerTone`, `bannerText`, `viewBox`, `zones[]`, `nodes[]`, `edges[]`.
- Any node inside `views.<viewId>.nodes[]` may set:
  - `external: true`: marks an external boundary context dependency (e.g., upstream ALB, external PostgreSQL, KMS). Rendered with dashed neutral border, recessed background, and muted `EXT` tag; excluded from internal component counts (`⊞ N`).
  - `childViewId?`: links to a deeper L4 child view in `spec.views`.

### `flowSteps.<flowKey>` (Optional `v2.1` — Numbered Cross-Level Flow Walkthroughs)
Defines ordered step-by-step interactive flow playback across both L2 environments and L3 child views:
```json
{
  "web": {
    "title": "Web / API Request Lifecycle (L2 -> L3)",
    "description": "End-to-end authenticated web request through ALB into API internals and PostgreSQL.",
    "steps": [
      { "step": 1, "viewId": "recommended", "from": "browser", "to": "alb", "label": "Same-Origin HTTPS", "note": "..." },
      { "step": 2, "viewId": "recommended-api", "from": "ext-edge", "to": "auth", "label": "JWT & Quota Check", "note": "..." }
    ]
  }
}
```
- Every `step.viewId` MUST exist in `spec.environments` or `spec.views`, and `step.from` / `step.to` MUST exist in that view's `nodes[]`.

### `findings[]` & `checklist[]`
- `findings[]`: `id`, `sev` (`"critical"|"high"|"medium"|"low"`), `repo` (any repo/service name), `category`, `nodeIds[]`, `title`, `file`, `impact`, `fix`.
- Optional `operation` data captures a versioned action, its prerequisites, expected outcome, verification, rollback and a supplied contract or observation. See [operational guidance](../../../../docs/assessment-evidence.md#operational-guidance) for the exact format. The same contract applies to `selfHosted.operations[]` with `id`.
- An optional `work` object on a finding or plan review specifies `type`, `owner`, `scope`, `component`, `checks`, optional `environment`, `status` and `adr`. See [work and priority](../../../../docs/assessment-evidence.md#work-for-operators-maintainers-and-reviewers).
- A scanned finding has `evidence` and a versioned `rule` reference. A present observation records `file`, `line` and, where available, `column`. An unverified local guard may add `evidence.guard` with its own same-file coordinates.
- A missing signal records a search `scope` with `globs`, `pattern` and `fileCount`. An absence with `attribution: "service"` cites `trigger: {kind: "service", file, line}`. The finding's `file` is the trigger's `file:line` and `evidence.file` is its path. For `attribution: "project"` both file fields are null. Neither type of absence has a match line or excerpt.
- Go inventories expose `project.repos[].go` with source evidence and `evidence.go.imports[].sites` with the import references. Grouped diagrams preserve the complete inventory. `vendored.trees` records embedded dependencies. Opt-in `vendored.findings` keeps separate `V` identifiers outside `findings` and `checklist`.
- Scans set `readOnly: true`. Snapshot tools use the supplied spec. The stdio host requires an explicit `--allow-repository` for local scans and saved history, regardless of this field.
- `scanMeta` records `scannedAt`, `commitSha` (nullable), `revisionStatus`, `toolVersion`, `kind`, `config` and `rules` keyed by rule ID. Entries give the rule version, threshold, severity policy and limitation at scan time. Older snapshots may lack any of these fields.
- Only scans with `--include-excerpts` store `excerpt` and `excerptStartLine` for present evidence. `excerptUnavailable` records an omission. An absence has no source line. `infra_why_finding` uses this snapshot without reopening the checkout.
- `checklist[]`: `id`, `label`, `tag` (display label), `priority` (`"critical"|"high"|"medium"|"low"`), `done`.

### `scaling`
- `statelessMatrix[]`: `{ component, classification, statefulness: "stateless"|"nearly-stateless"|"stateful", stateHeld, horizontalReady, blocker }`.
- `stages[]`: Relevant steps `{ stage, name?, target, changes }`.
- `capacityTests[]` holds a plan `{ id, name, tool?, goal?, threshold }` or a structured `target` with an optional `run`. Status is derived from compatible measurements.
- `estimates[]` records each `assumption` or `model` with units, workload, conditions and a source or derivation. See [targets, runs and limits](../../../../docs/assessment-evidence.md#capacity-tests-and-estimates).

### `multicloud`
- `scaleToZeroVerdict`: `{ headline, canScaleToZero[], cannotScaleToZero[], tip }`.
- `providers[]` needs distinct `id` values, `name`, and `compute` or `verdict`. Other fields include `scaleToZero`, `database` (or `datastore` / `postgres`), `queue` (or `messaging`) and `monthlyEst`. Any provider ID is valid (`aws`, `gcp`, `azure`, `hetzner`, `oci`, `fly`, `cloudflare`, `selfhosted`, etc.).

### `iamAndNetwork`
- `ilbVerdict`: `{ neededNow: boolean, summary, reasons[], whenNeeded[] }`.
- `separationPrinciples[]`: `string[]`.
- `serviceAccounts[]`: `{ name, workload, roles[], secrets[], mustNotHave }`.

### `compliance` & `selfHosted` (Conditional via `notApplicable`)
- **`compliance`**: Set `notApplicable: "<reason>"` for internal non-PII systems; otherwise populate `gdprScorecard[]` (with canonical `category: "dsar"|"erasure"|"retention"|"encryption"|"audit"|"residency"|"general"`), `reprocessingRisks[]`, `customerReadiness[]` (with optional explicit `badge` string), and `contractualChecklist[]`.
- **`selfHosted`**: Set `notApplicable: "<reason>"` for 100% cloud-native serverless/K8s projects; otherwise populate `headline`, `summary`, `ingressOptions[]`, `addOnServices[]`, `bareMetalChecklist[]`, and `graduationTriggers[]`.

### `decisionRationale[]`
- `{ id, appliesTo[], decision, why[], hybridNuance?, tradeoffsAndCaveats[] }`.
