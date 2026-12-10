import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export * from "./core.mjs";

export function loadSpec(specPath) {
  const full = resolve(specPath);
  const raw = readFileSync(full, "utf8");
  return JSON.parse(raw);
}

/**
 * Project- and cloud-agnostic MCP tool registry (Single Source of Truth for MCP tools/list,
 * CLI help, and materialized .mcpfs/tools wrappers).
 * No project-specific enums (tier, repo, cloud) are hardcoded here — values are validated
 * dynamically against the loaded infra-spec JSON.
 */
export const TOOL_DEFINITIONS = [
  {
    name: "infra_nodes",
    description: "List infrastructure nodes for an environment defined in the loaded spec, with status, tech stack, files, and notes.",
    inputSchema: {
      type: "object",
      properties: {
        env: { type: "string", description: "Environment key from spec.environments (defaults to spec.defaultEnv)" },
        status: { type: "string", enum: ["ok", "warn", "critical"], description: "Filter by node health status" },
        repo: { type: "string", description: "Filter by repository or service name from the spec" },
      },
    },
  },
  {
    name: "infra_findings",
    description: "Query audited infrastructure findings and blockers filtered by severity, repo/service, category, or nodeId.",
    inputSchema: {
      type: "object",
      properties: {
        sev: { type: "string", enum: ["critical", "high", "medium", "low"], description: "Severity filter" },
        repo: { type: "string", description: "Repository or service name filter" },
        category: { type: "string", description: "Substring match on finding category" },
        node: { type: "string", description: "Filter findings linked to a specific node ID" },
      },
    },
  },
  {
    name: "infra_capacity",
    description: "Simulate infrastructure capacity headroom and peak saturation using the spec's polymorphic capacityModel (connection-pool, serverless-concurrency, k8s-replicas, or custom).",
    inputSchema: {
      type: "object",
      properties: {
        tier: { type: "string", description: "Tier ID from spec.capacityModel.tiers (or legacy pgSimulatorDefaults.tiers)" },
        maxInstances: { type: "number", description: "API / compute instance count (connection-pool mode)" },
        workerInstances: { type: "number", description: "Background worker instance count (connection-pool mode)" },
        apiPool: { type: "number", description: "DB pool size per API instance (connection-pool mode)" },
        workerPool: { type: "number", description: "DB pool size per worker instance (connection-pool mode)" },
        jobPool: { type: "number", description: "DB pool size for migrate/batch jobs (connection-pool mode)" },
        listenConnectionsPerApi: { type: "number", description: "Dedicated non-pooled connections per API instance e.g. LISTEN/NOTIFY (connection-pool mode)" },
        rps: { type: "number", description: "Peak requests per second (serverless-concurrency mode)" },
        avgDurationMs: { type: "number", description: "Average execution duration in ms (serverless-concurrency mode)" },
        burstFactor: { type: "number", description: "Traffic burst multiplier (serverless-concurrency mode)" },
        queueWorkers: { type: "number", description: "Concurrent queue consumers (serverless-concurrency mode)" },
        serviceCount: { type: "number", description: "Number of microservices (k8s-replicas mode)" },
        replicasPerService: { type: "number", description: "Average replicas per service (k8s-replicas mode)" },
        cpuPerPod: { type: "number", description: "vCPU request per pod (k8s-replicas mode)" },
        surgePct: { type: "number", description: "Rolling update maxSurge percentage (k8s-replicas mode)" },
        demand: { type: "number", description: "Baseline demand (custom capacity mode)" },
        burstMultiplier: { type: "number", description: "Peak burst multiplier (custom capacity mode)" },
      },
    },
  },
  {
    name: "infra_cost",
    description: "Estimate monthly infrastructure cost using the spec's costModel (either declarative formula dimensions or managed compute/datastore/queue model). Supports named scenario presets.",
    inputSchema: {
      type: "object",
      properties: {
        scenario: { type: "string", description: "Scenario preset ID from spec.costModel.scenarios" },
        tier: { type: "string", description: "Capacity/database tier ID from spec" },
        sla: { type: "boolean", description: "Select an SLA-backed tier when tier is omitted" },
        apiInstances: { type: "number", description: "API instance count" },
        apiCpu: { type: "number", description: "API vCPU profile" },
        workerInstances: { type: "number", description: "Worker instance count" },
        workerVcpu: { type: "number", description: "vCPU per worker instance" },
        activeHours: { type: "number", description: "Active hours/month for request vs instance billing (alias: sseHours)" },
        sseHours: { type: "number", description: "Alias for activeHours (long-lived streaming hours/month)" },
        storageGb: { type: "number", description: "Database storage in GB" },
        unitCount: { type: "number", description: "Business scale units (orgs, tenants, 1M reqs, services)" },
        queueMode: { type: "string", description: "Queue/cache mode (e.g. none, base, pico, ha)" },
        stagingMode: { type: "string", description: "Staging mode (e.g. off, zero, on)" },
        staging: { type: "boolean", description: "Legacy boolean shortcut for stagingMode='on'" },
        cdnFrontend: { type: "boolean", description: "Serve frontend via static CDN vs container (alias: gcsFrontend)" },
        gcsFrontend: { type: "boolean", description: "Alias for cdnFrontend" },
        wafEnabled: { type: "boolean", description: "Enable managed edge WAF / rate limiting" },
        observabilityEnabled: { type: "boolean", description: "Include managed observability cost" },
      },
    },
  },
  {
    name: "infra_scale",
    description: "Return stateless vs. stateful matrix, progressive horizontal scaling roadmap, and capacity/chaos test plan.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "infra_clouds",
    description: "Compare candidate cloud and self-hosted providers defined in the spec, including honest scale-to-zero analysis.",
    inputSchema: {
      type: "object",
      properties: {
        cloud: { type: "string", description: "Provider ID from spec.multicloud.providers (e.g. aws, gcp, azure, hetzner, oci, selfhosted)" },
      },
    },
  },
  {
    name: "infra_iam",
    description: "Return Internal Load Balancer (ILB) decision analysis, environment separation principles, and least-privilege Service Accounts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "infra_compliance",
    description: "Return data protection / GDPR readiness scorecard, DSAR/erasure gaps, reprocessing vs erasure conflicts, customer eligibility, and contractual checklist.",
    inputSchema: {
      type: "object",
      properties: {
        area: { type: "string", enum: ["all", "gdpr", "dsar", "reprocessing", "customers", "contracts"] },
      },
    },
  },
  {
    name: "infra_search",
    description: "Full-text search across nodes, findings, IAM service accounts, cloud options, compliance scorecard, and contractual items.",
    inputSchema: {
      type: "object",
      required: ["query"],
      properties: {
        query: { type: "string", description: "Search keyword or phrase" },
      },
    },
  },
  {
    name: "infra_diff",
    description: "Compare two environments in the spec and return an agent-ready ADR amendment diff payload with added/removed/changed nodes, edges, findings, and decision rationale.",
    inputSchema: {
      type: "object",
      required: ["fromEnv", "toEnv"],
      properties: {
        fromEnv: { type: "string", description: "Source environment key from spec.environments" },
        toEnv: { type: "string", description: "Target environment key from spec.environments" },
      },
    },
  },
  {
    name: "infra_tickets",
    description: "Generate component-linked engineering tickets (JSON, Jira CSV, Linear CSV, or Markdown) with code evidence, ADR refs, and acceptance criteria, optionally scoped to an environment diff.",
    inputSchema: {
      type: "object",
      properties: {
        sev: { type: "string", enum: ["critical", "high", "medium", "low"] },
        repo: { type: "string", description: "Repository or service name filter" },
        fromEnv: { type: "string", description: "Optional source environment key for diff-scoped tickets" },
        toEnv: { type: "string", description: "Optional target environment key for diff-scoped tickets" },
        format: { type: "string", enum: ["json", "jira-csv", "linear-csv", "md"] },
      },
    },
  },
  {
    name: "infra_self_hosted",
    description: "Return self-hosted / bare-metal / VPS playbook: ingress trade-offs, add-on services, host hardening checklist, and cloud graduation triggers (or notApplicable reason).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "infra_scan_repo",
    description: "Polyglot project-agnostic auto-scanner: inspects any local repository (Node/TS, Python, Go, .NET, Java, Rust, IaC, K8s/Helm, Docker, CI) and emits a valid starter infra-spec JSON.",
    inputSchema: {
      type: "object",
      required: ["repoPath"],
      properties: {
        repoPath: { type: "string", description: "Absolute or relative path to the repository to scan" },
        projectName: { type: "string", description: "Display name for the project" },
        orgName: { type: "string", description: "Organization name (optional)" },
      },
    },
  },
];

/**
 * Returns spec-aware MCP tool definitions.
 * When `spec.costModel` uses declarative formula mode (`dimensions[]`), dynamically
 * injects each dimension into `infra_cost.inputSchema.properties` so strict MCP clients
 * discover custom dimensions (e.g. millionsReq, nodes, storageGb) automatically.
 */
export function getToolDefinitions(spec) {
  const dims = spec?.costModel?.dimensions;
  if (!Array.isArray(dims) || dims.length === 0) return TOOL_DEFINITIONS;
  return TOOL_DEFINITIONS.map((tool) => {
    if (tool.name !== "infra_cost") return tool;
    const extraProps = {};
    for (const d of dims) {
      const jsonType = d.type === "toggle" ? "boolean" : (d.type === "slider" || d.type === "number") ? "number" : "string";
      extraProps[d.id] = {
        type: jsonType,
        description: `${d.label || d.id}${d.unit ? ` (${d.unit})` : ""} [spec dimension, default: ${d.default}]`,
      };
    }
    return {
      ...tool,
      inputSchema: {
        ...tool.inputSchema,
        properties: {
          ...tool.inputSchema.properties,
          ...extraProps,
        },
      },
    };
  });
}
