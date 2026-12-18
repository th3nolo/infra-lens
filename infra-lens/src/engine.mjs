import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import * as core from "./core.mjs";
import { autoLayoutSpec, autoLayoutView } from "./layout.mjs";
import { firefoxSpec } from "./firefox-spec.mjs";
import { scanRepository, VALID_REPO_KINDS } from "./scanner.mjs";
import { discoverRepository } from "./repo-discovery.mjs";
import { whyFinding } from "./why-finding.mjs";
import { findPath, DEFAULT_PATH_HOPS, MAX_PATH_HOPS } from "./path.mjs";
import { assessmentView } from "./assessment.mjs";
import { askSnapshot } from "./ask.mjs";
export { askSnapshot };
export { whyFinding, findPath };
export { detectGitCommitSha } from "./scan-provenance.mjs";

export * from "./core.mjs";
export { autoLayoutSpec, autoLayoutView } from "./layout.mjs";

export function loadSpec(specPath) {
  const full = resolve(specPath);
  const raw = readFileSync(full, "utf8");
  return JSON.parse(raw);
}

export function resolveStatePaths(projectId, stateDir) {
  const baseDir = stateDir ? resolve(stateDir) : resolve(process.cwd(), ".infra-lens");
  const safeId = String(projectId || "project").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "project";
  const projectDir = join(baseDir, safeId);
  return {
    baseDir,
    projectDir,
    graphPath: join(projectDir, "graph.json"),
    previousPath: join(projectDir, "previous.json"),
  };
}

export function saveScanGraph(spec, repoPath, opts = {}) {
  const projectId = spec?.project?.id || "project";
  const paths = resolveStatePaths(projectId, opts.stateDir);
  mkdirSync(paths.projectDir, { recursive: true });

  let previousSpec = null;
  if (opts.sincePath) {
    previousSpec = loadSpec(opts.sincePath);
  } else if (existsSync(paths.graphPath)) {
    try {
      previousSpec = loadSpec(paths.graphPath);
      writeFileSync(paths.previousPath, JSON.stringify(previousSpec, null, 2) + "\n", "utf8");
    } catch {
      previousSpec = null;
    }
  }

  const enriched = {
    ...spec,
    scanMeta: {
      ...spec.scanMeta,
      scannedAt: spec.scanMeta?.scannedAt ?? opts.scannedAt ?? null,
      commitSha: spec.scanMeta?.commitSha ?? null,
      repoPath: resolve(repoPath),
      kind: spec.scanMeta?.kind ?? spec.project?.kind ?? null,
    },
  };

  let changes = null;
  if (previousSpec) {
    changes = core.diffSpecs(previousSpec, enriched);
    enriched.changesSincePrevious = changes;
  }

  writeFileSync(paths.graphPath, JSON.stringify(enriched, null, 2) + "\n", "utf8");
  return {
    spec: enriched,
    graphPath: paths.graphPath,
    previousPath: previousSpec ? paths.previousPath : null,
    changes,
  };
}

export function listStoredProjects(stateDir) {
  const baseDir = stateDir ? resolve(stateDir) : resolve(process.cwd(), ".infra-lens");
  if (!existsSync(baseDir)) return [];
  const projects = [];
  for (const entry of readdirSync(baseDir).sort()) {
    const full = join(baseDir, entry);
    try {
      if (statSync(full).isDirectory() && existsSync(join(full, "graph.json"))) {
        projects.push(entry);
      }
    } catch {
      // ignore unreadable entries
    }
  }
  return projects;
}

export function discoverStoredProjectId(stateDir) {
  const baseDir = stateDir ? resolve(stateDir) : resolve(process.cwd(), ".infra-lens");
  const projects = listStoredProjects(baseDir);
  if (projects.length === 1) return projects[0];
  if (projects.length > 1) {
    throw new Error(
      `Multiple projects found in ${baseDir}: ${projects.join(", ")}. Pass --project <id> to choose one.`,
    );
  }
  return null;
}

export function loadStoredChanges(opts = {}) {
  if (opts.previousPath && opts.currentPath) {
    return core.diffSpecs(loadSpec(opts.previousPath), loadSpec(opts.currentPath));
  }
  let projectId = opts.projectId;
  if (!projectId) {
    if (opts.stateDir) {
      projectId = discoverStoredProjectId(opts.stateDir) || opts.spec?.project?.id;
    } else {
      projectId = opts.spec?.project?.id || discoverStoredProjectId(opts.stateDir);
    }
  }
  const paths = resolveStatePaths(projectId, opts.stateDir);
  const currentSpec = opts.currentPath
    ? loadSpec(opts.currentPath)
    : (existsSync(paths.graphPath) ? loadSpec(paths.graphPath) : opts.spec || null);
  const prevPath = opts.previousPath || paths.previousPath;
  if (!existsSync(prevPath)) {
    throw new Error(
      `No previous scan found for "${projectId || "project"}" at ${prevPath}. Run \`infra-lens scan <repo> --save\` at least twice (or pass --previous <path>).`,
    );
  }
  if (!currentSpec) {
    throw new Error(`No current scan graph found at ${paths.graphPath}. Run \`infra-lens scan <repo> --save\` first.`);
  }
  return core.diffSpecs(loadSpec(prevPath), currentSpec);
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
        profile: { type: "string", description: "Deployment profile ID, or all for the deduplicated union" },
        env: { type: "string", description: "Restrict deployment profiles by environment" },
        decision: { type: "string", description: "Filter by assessment status" },
        priority: { type: "string", enum: ["critical", "high", "medium", "low"], description: "Deployment priority, independent of original severity" },
        includeResolved: { type: "boolean", description: "Include mitigated, superseded and inapplicable decisions" },
        sev: { type: "string", enum: ["critical", "high", "medium", "low"], description: "Severity filter" },
        repo: { type: "string", description: "Repository or service name filter" },
        category: { type: "string", description: "Substring match on finding category" },
        node: { type: "string", description: "Filter findings linked to a specific node ID" },
      },
    },
  },
  {
    name: "infra_why_finding",
    description: "Explain one finding from this snapshot. Returns its recorded citation or search scope, any verbatim excerpt, rule, severity rationale, scan provenance and limits. Never opens the repository.",
    inputSchema: {
      type: "object",
      required: ["findingId"],
      additionalProperties: false,
      properties: {
        profile: { type: "string", description: "Deployment profile ID, or all for the deduplicated union" },
        env: { type: "string", description: "Restrict deployment profiles by environment" },
        findingId: { type: "string", minLength: 1, description: "Exact ID returned by infra_findings, e.g. S1" },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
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
        concurrentStreams: { type: "number", description: "Concurrent streams in this scenario" },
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
    description: "Return scaling decisions, modeled estimates and capacity tests for a selected deployment.",
    inputSchema: { type: "object", properties: {
      tier: { type: "string" }, env: { type: "string" }, profile: { type: "string" },
    } },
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
        profile: { type: "string", description: "Deployment profile ID, or all for the deduplicated union" },
        env: { type: "string", description: "Restrict deployment profiles by environment" },
        query: { type: "string", description: "Search keyword or phrase" },
      },
    },
  },
  {
    name: "infra_diff",
    description: "Compare two environments (with recursive L3 service internal diffs) OR compare any two child views directly (`fromView`/`toView`) and return an agent-ready ADR amendment diff payload.",
    inputSchema: {
      type: "object",
      properties: {
        fromEnv: { type: "string", description: "Source environment key from spec.environments" },
        toEnv: { type: "string", description: "Target environment key from spec.environments" },
        fromView: { type: "string", description: "Optional source view key (environment or spec.views ID) for direct view diff" },
        toView: { type: "string", description: "Optional target view key (environment or spec.views ID) for direct view diff" },
        viewDiff: { type: "boolean", description: "When true, diff any two views/environments via diffViews" },
      },
    },
  },
  {
    name: "get_service_internals",
    description: "Inspect C4 Level 3/4 internal architecture of a drillable service node (internal components, external boundary nodes, edges, breadcrumbs, linked findings, and nested drillables). Omit nodeId and viewId to list all drillable nodes.",
    inputSchema: {
      type: "object",
      properties: {
        env: { type: "string", description: "Environment key from spec.environments (defaults to spec.defaultEnv)" },
        nodeId: { type: "string", description: "Node ID to drill into (e.g. 'api', 'worker')" },
        viewId: { type: "string", description: "Optional explicit child view ID from spec.views (e.g. 'recommended-api')" },
      },
    },
  },
  {
    name: "get_flow_walkthrough",
    description: "Return ordered numbered step-by-step flow walkthrough across L2 environments and L3 child views with resolved node labels and notes. Omit flow to list available flows.",
    inputSchema: {
      type: "object",
      properties: {
        flow: { type: "string", description: "Flow key from spec.flowSteps (e.g. 'web', 'async')" },
      },
    },
  },
  {
    name: "infra_tickets",
    description: "Export actionable work with scope, ownership, evidence and completion checks. No tracker requests are sent.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string", description: "Deployment profile ID, or all for the deduplicated union" },
        env: { type: "string", description: "Restrict deployment profiles by environment" },
        sev: { type: "string", enum: ["critical", "high", "medium", "low"] },
        repo: { type: "string", description: "Repository or service name filter" },
        owner: { type: "string", enum: ["operator", "maintainer", "reviewer"] },
        scope: { type: "string", enum: ["deployment", "upstream", "review"] },
        workType: { type: "string", enum: ["verification", "hardening", "defect", "review"] },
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
    description: "Generate an architecture spec with source evidence, inventory pinned Git build signals with mode=discover, or produce a pinned Firefox build slice with mode=firefox-build. Requires host repository access.",
    inputSchema: {
      type: "object",
      required: ["repoPath"],
      properties: {
        repoPath: { type: "string", description: "Absolute or relative path to the repository to scan" },
        mode: { type: "string", enum: ["scan", "discover", "firefox-build"], default: "scan", description: "Use discover for an offline pinned inventory without reading source." },
        revision: { type: "string", description: "Full commit ID required with mode=firefox-build. With mode=discover, defaults to local HEAD." },
        buildFile: { type: "string", description: "Optional moz.build path; Firefox mode only, paired with buildTarget" },
        buildTarget: { type: "string", description: "Optional scoped target path; Firefox mode only, paired with buildFile" },
        projectName: { type: "string", description: "Display name for the project" },
        orgName: { type: "string", description: "Organization name (optional)" },
        kind: { type: "string", enum: VALID_REPO_KINDS, description: "Optional override for repository kind classification" },
        includeExcerpts: { type: "boolean", default: false, description: "Embed source lines and adjacent context. Enable only for snapshots allowed to contain source code." },
        includeVendored: { type: "boolean", default: false, description: "Check vendored native files separately and return the results in vendored.findings." },
      },
    },
  },
  {
    name: "infra_layout",
    description: "Deterministically auto-layout topology nodes, enclosing zones, viewBox, and Liang-Barsky obstacle-avoiding orthogonal edge routes for an environment, C4 child view, or entire spec.",
    inputSchema: {
      type: "object",
      properties: {
        env: { type: "string", description: "Optional environment key from spec.environments to layout" },
        view: { type: "string", description: "Optional view key (environment or spec.views ID) to layout" },
        force: { type: "boolean", description: "When true, recompute coordinates and routes even if already present" },
      },
    },
  },
  {
    name: "infra_blast_radius",
    description: "Trace possible upstream and downstream impacts in one environment or child view. Each hop links to its predecessor and cites saved evidence or explains an inference. Includes recorded owners, findings and nodes with no observed dependents. This graph cannot verify an outage.",
    inputSchema: {
      type: "object",
      required: ["nodeId"],
      properties: {
        env: { type: "string", description: "Environment key from spec.environments (defaults to spec.defaultEnv)" },
        view: { type: "string", description: "Optional view key (environment or spec.views ID; takes precedence over env)" },
        nodeId: { type: "string", description: "Node ID to simulate failing (e.g. 'db', 'alb', 'api', 'queue')" },
      },
    },
  },
  {
    name: "infra_path",
    description: "Find a shortest directed path in a single snapshot view. Each edge cites saved evidence or explains the inference. Includes bounded alternatives and distinguishes a disconnection from an incomplete search.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["from", "to"],
      properties: {
        from: { type: "string", minLength: 1, description: "Starting node ID" },
        to: { type: "string", minLength: 1, description: "Destination node ID" },
        env: { type: "string", minLength: 1, description: "Environment key, defaults to the snapshot's default environment" },
        view: { type: "string", minLength: 1, description: "Environment or child view key, takes precedence over env" },
        maxHops: { type: "integer", minimum: 0, maximum: MAX_PATH_HOPS, default: DEFAULT_PATH_HOPS },
      },
    },
  },
  {
    name: "infra_export_mermaid",
    description: "Export any L2 environment, L3/L4 service internals view, or all views as valid Mermaid flowchart syntax so models and agents can read the topology directly without parsing HTML.",
    inputSchema: {
      type: "object",
      properties: {
        env: { type: "string", description: "Environment key from spec.environments (defaults to spec.defaultEnv)" },
        view: { type: "string", description: "Optional view key (environment or spec.views ID; takes precedence over env)" },
        all: { type: "boolean", description: "When true, export all environments and C4 child views as labeled fenced Mermaid blocks" },
        direction: { type: "string", enum: ["LR", "TD", "TB", "RL", "BT"], description: "Mermaid flowchart direction (default: LR)" },
        flow: { type: "string", description: "Optional flow key from spec.flowSteps to annotate edges with step numbers" },
      },
    },
  },
  {
    name: "infra_changes",
    description: "Diff two persisted repository scan graphs over time (added/removed/changed nodes, edges, and new/resolved findings). Uses stored .infra-lens/<project-id>/previous.json & graph.json, explicit previousPath/currentPath, or embedded spec.changesSincePrevious.",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Project id inside stateDir (defaults to active spec project.id)" },
        stateDir: { type: "string", description: "Override state directory (default: ./.infra-lens)" },
        previousPath: { type: "string", description: "Explicit path to a previous scan graph JSON" },
        currentPath: { type: "string", description: "Explicit path to a current scan graph JSON" },
      },
    },
  },
];

// Review new tools here before exposing them to offline readers. Use the
// same boundary for discovery, dispatch and materialized snapshot wrappers.
const snapshotTools = new Set([
  "infra_nodes", "infra_findings", "infra_why_finding", "infra_capacity", "infra_cost",
  "infra_scale", "infra_clouds", "infra_iam", "infra_compliance", "infra_search",
  "infra_diff", "get_service_internals", "get_flow_walkthrough", "infra_tickets",
  "infra_self_hosted", "infra_layout", "infra_blast_radius", "infra_path", "infra_export_mermaid",
  // Historical aliases for pure tools.
  "diff_environments", "infra_internals", "infra_flow",
]);

const EXPERIMENTAL_ASK_TOOL = {
  name: "infra_ask",
  description: "Experimental fixed-template snapshot questions. Exact node IDs or canonical owner/repo names in scan-org views; returns typed evidence and declines unsupported phrasing. No model, filesystem, or network access.",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: { type: "object", additionalProperties: false, required: ["question"], properties: {
    question: { type: "string", minLength: 1, maxLength: 300 },
    env: { type: "string", minLength: 1, description: "Exact saved environment or view key" },
  } },
};

export function snapshotToolAllowed(name, { experimentalAsk = false } = {}) {
  return snapshotTools.has(name) || (experimentalAsk === true && name === "infra_ask");
}

export const snapshotError = Object.freeze({ error: "requires a repository", code: "snapshot-read-only" });

/**
 * Returns spec-aware MCP tool definitions.
 * When `spec.costModel` uses declarative formula mode (`dimensions[]`), dynamically
 * injects each dimension into `infra_cost.inputSchema.properties` so strict MCP clients
 * discover custom dimensions (e.g. millionsReq, nodes, storageGb) automatically.
 */
export function getToolDefinitions(spec, { readOnly = spec?.readOnly === true, experimentalAsk = false } = {}) {
  const normal = readOnly ? TOOL_DEFINITIONS.filter(t => snapshotToolAllowed(t.name)) : TOOL_DEFINITIONS;
  const catalog = experimentalAsk === true ? [...normal, EXPERIMENTAL_ASK_TOOL] : normal;
  const dims = spec?.costModel?.dimensions;
  if (!Array.isArray(dims) || dims.length === 0) return catalog;
  return catalog.map((tool) => {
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

/**
 * Single Source of Truth MCP/CLI tool dispatcher shared by stdio MCP server and programmatic callers.
 */
export function dispatchTool(spec, name, args = {}, { readOnly = spec?.readOnly === true, experimentalAsk = false } = {}) {
  if (name === "infra_ask" && experimentalAsk !== true) return snapshotError;
  if (readOnly && !snapshotToolAllowed(name, { experimentalAsk })) return snapshotError;
  switch (name) {
    case "infra_nodes":
      return core.queryNodes(spec, args);
    case "infra_findings":
      return core.queryFindings(spec, args);
    case "infra_why_finding":
      if (!args || typeof args !== "object" || Object.keys(args).some(key => !["findingId", "profile", "env"].includes(key))) {
        throw new Error("infra_why_finding accepts findingId and optional profile and env filters.");
      }
      return whyFinding(spec, args.findingId, args);
    case "infra_capacity":
      return core.simulateCapacity(spec, args);
    case "infra_cost":
      return core.estimateCost(spec, args);
    case "infra_scale":
      return core.queryScaling(spec, args);
    case "infra_clouds":
      return core.queryClouds(spec, args);
    case "infra_iam":
      return core.queryIam(spec);
    case "infra_compliance":
      return core.queryCompliance(spec, args);
    case "infra_search":
      return core.searchSpec(assessmentView(spec, args), args.query);
    case "infra_diff":
    case "diff_environments": {
      if (args.fromView || args.toView || args.viewDiff) {
        return core.diffViews(spec, args.fromView || args.fromEnv, args.toView || args.toEnv);
      }
      return core.diffEnvironments(spec, args.fromEnv, args.toEnv);
    }
    case "get_service_internals":
    case "infra_internals": {
      if (!args.nodeId && !args.viewId) {
        return {
          project: spec?.project?.name || "Project",
          drillableNodes: core.listDrillableNodes(spec, args.env),
        };
      }
      return core.getNodeInternals(spec, args.env, args.nodeId, args.viewId);
    }
    case "get_flow_walkthrough":
    case "infra_flow": {
      if (!args.flow) {
        const availableFlows = core.listFlows(spec);
        const flows = {};
        for (const f of availableFlows) {
          flows[f.key] = core.getFlowWalkthrough(spec, f.key);
        }
        return {
          project: spec?.project?.name || "Project",
          availableFlows,
          flows,
        };
      }
      return core.getFlowWalkthrough(spec, args.flow);
    }
    case "infra_tickets":
      return core.generateTickets(spec, args);
    case "infra_self_hosted":
      return core.querySelfHosted(spec);
    case "infra_scan_repo":
      if (args.mode === "discover") return discoverRepository(args.repoPath, args.revision);
      if (args.mode === "firefox-build") return firefoxSpec(args.repoPath, args);
      if ((args.mode !== undefined && args.mode !== "scan") || args.revision !== undefined) {
        throw new Error("Use mode=discover for a pinned revision, or mode=scan for an ordinary scan.");
      }
      return scanRepository(args.repoPath, args.projectName, args.orgName, {
        kind: args.kind, includeExcerpts: args.includeExcerpts === true, includeVendored: args.includeVendored === true,
      });
    case "infra_layout": {
      const laidOut = autoLayoutSpec(spec, {
        env: args.env,
        view: args.view,
        force: Boolean(args.force),
      });
      const targetKey = args.view || args.env || null;
      const viewsUpdated = targetKey
        ? [targetKey]
        : [
            ...Object.keys(laidOut.environments || {}),
            ...Object.keys(laidOut.views || {}),
          ];
      return {
        project: laidOut.project?.name || "Project",
        force: Boolean(args.force),
        viewsUpdated,
        ...(targetKey
          ? {
              viewKey: targetKey,
              view: laidOut.environments?.[targetKey] || laidOut.views?.[targetKey] || null,
            }
          : {}),
        spec: laidOut,
      };
    }
    case "infra_blast_radius": {
      const viewKey = args.view || args.env || spec?.defaultEnv || Object.keys(spec?.environments || {})[0];
      const nodeId = args.nodeId || args.node;
      if (!nodeId) {
        throw new Error("Missing required parameter: nodeId");
      }
      return core.computeBlastRadius(spec, viewKey, nodeId);
    }
    case "infra_path":
      return findPath(spec, args);
    case "infra_ask":
      return askSnapshot(spec, args);
    case "infra_export_mermaid":
      return core.exportMermaid(spec, {
        env: args.env,
        view: args.view,
        all: Boolean(args.all),
        direction: args.direction,
        flow: args.flow,
        fenced: Boolean(args.fenced),
      });
    case "infra_changes": {
      if (!args.previousPath && !args.currentPath && !args.stateDir && !args.projectId && spec?.changesSincePrevious) {
        return spec.changesSincePrevious;
      }
      return loadStoredChanges({
        spec,
        projectId: args.projectId,
        stateDir: args.stateDir,
        previousPath: args.previousPath,
        currentPath: args.currentPath,
      });
    }
    default:
      throw new Error(`Unknown MCP tool: ${name}`);
  }
}
