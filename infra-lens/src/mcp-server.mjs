import { statSync } from "node:fs";
import { createInterface } from "node:readline";
import { TOOL_VERSION } from "./scan-provenance.mjs";
import {
  dispatchTool as dispatchEngineTool,
  exportMarkdown,
  exportMermaid,
  generateTickets,
  getFlowWalkthrough,
  getNodeInternals,
  getToolDefinitions,
  snapshotToolAllowed,
  snapshotError,
  listFlows,
  loadSpec,
  queryChecklist,
  queryClouds,
  queryCompliance,
  queryFindings,
  queryIam,
  queryScaling,
  querySelfHosted,
} from "./engine.mjs";

import { assessmentView } from "./assessment.mjs";
export const SERVER_VERSION = TOOL_VERSION;

/**
 * Builds the virtual MCP resource catalog (compatible with openai/mcpfs VFS mounts).
 * Each resource maps cleanly to a readable file under `resources/` when mounted via mcpfs.
 */
export function buildResources(spec) {
  spec = assessmentView(spec);
  const id = spec.project?.id || "project";
  const envKeys = Object.keys(spec.environments || {});

  const resources = [
    {
      uri: `infra://${id}/summary.md`,
      name: `${id}-summary.md`,
      description: `Full Markdown infrastructure analysis for ${spec.project?.name || id}`,
      mimeType: "text/markdown",
      read: () => exportMarkdown(spec, { fullFindings: true }),
    },
    {
      uri: `infra://${id}/findings.ndjson`,
      name: `${id}-findings.ndjson`,
      description: "Findings for the saved default profile or repository (1 JSON object per line — ideal for grep/jq)",
      mimeType: "application/x-ndjson",
      read: () => queryFindings(spec).findings.map((f) => JSON.stringify(f)).join("\n") + "\n",
    },
    {
      uri: `infra://${id}/findings.tsv`,
      name: `${id}-findings.tsv`,
      description: "Tab-separated findings table (ideal for awk/cut/grep)",
      mimeType: "text/tab-separated-values",
      read: () => {
        const cols = ["id", "sev", "repo", "category", "title", "file", "fix"];
        if (spec.activeAssessment || spec.scanMeta?.snapshotId) cols.push("decision", "priority", "check");
        if (spec.findings?.some(f => f.operation)) cols.push("guidance");
        const rows = queryFindings(spec).findings.map(f => {
          const row = { ...f, guidance: f.operationReview?.summary, decision: f.assessment?.status, priority: f.assessment?.priority, check: f.assessment?.check };
          return cols.map(c => String(row[c] ?? "").replace(/[\t\r\n]+/g, " ")).join("\t");
        });
        return [cols.join("\t"), ...rows].join("\n") + "\n";
      },
    },
    {
      uri: `infra://${id}/scaling-and-capacity.json`,
      name: `${id}-scaling-and-capacity.json`,
      description: "Stateless vs. stateful matrix, horizontal scaling roadmap, and capacity test plan",
      mimeType: "application/json",
      read: () => JSON.stringify(queryScaling(spec), null, 2) + "\n",
    },
    {
      uri: `infra://${id}/multicloud.json`,
      name: `${id}-multicloud.json`,
      description: "Multi-cloud and hosting provider comparison with scale-to-zero analysis",
      mimeType: "application/json",
      read: () => JSON.stringify(queryClouds(spec), null, 2) + "\n",
    },
    {
      uri: `infra://${id}/iam-and-ilb.json`,
      name: `${id}-iam-and-ilb.json`,
      description: "Internal Load Balancer verdict, separation principles, and least-privilege Service Accounts",
      mimeType: "application/json",
      read: () => JSON.stringify(queryIam(spec), null, 2) + "\n",
    },
    {
      uri: `infra://${id}/compliance-gdpr-contracts.json`,
      name: `${id}-compliance-gdpr-contracts.json`,
      description: "Data protection/GDPR scorecard, reprocessing vs erasure conflicts, customer eligibility, and contractual checklist",
      mimeType: "application/json",
      read: () => JSON.stringify(queryCompliance(spec), null, 2) + "\n",
    },
    {
      uri: `infra://${id}/checklist.json`,
      name: `${id}-checklist.json`,
      description: "Pre-production readiness checklist",
      mimeType: "application/json",
      read: () => JSON.stringify(queryChecklist(spec), null, 2) + "\n",
    },
    {
      uri: `infra://${id}/self-hosted-playbook.json`,
      name: `${id}-self-hosted-playbook.json`,
      description: "Self-hosted / bare-metal ingress options, add-on services, host hardening checklist, and cloud graduation triggers",
      mimeType: "application/json",
      read: () => JSON.stringify(querySelfHosted(spec), null, 2) + "\n",
    },
    {
      uri: `infra://${id}/tickets-jira.csv`,
      name: `${id}-tickets-jira.csv`,
      description: "Component-linked Jira-importable CSV tickets with code evidence, ADR refs, and acceptance criteria",
      mimeType: "text/csv",
      read: () => generateTickets(spec, { format: "jira-csv" }),
    },
    {
      uri: `infra://${id}/tickets-linear.csv`,
      name: `${id}-tickets-linear.csv`,
      description: "Component-linked Linear-importable CSV tickets with code evidence, ADR refs, and acceptance criteria",
      mimeType: "text/csv",
      read: () => generateTickets(spec, { format: "linear-csv" }),
    },
  ];

  if (Array.isArray(spec.org?.vendoringProvenance)) {
    resources.push({
      uri: `infra://${id}/vendoring-provenance.json`,
      name: "vendoring-provenance.json",
      description: "Recorded source imports and commit-scoped blob witnesses (not live dependencies)",
      mimeType: "application/json",
      read: () => JSON.stringify(spec.org.vendoringProvenance, null, 2) + "\n",
    });
  }
  if (spec.project?.coverage) {
    resources.push({
      uri: `infra://${id}/coverage.json`,
      name: `${id}-coverage.json`,
      description: "Analyzed paths, skipped paths and reasons, and applied scan limits",
      mimeType: "application/json",
      read: () => JSON.stringify(spec.project.coverage, null, 2) + "\n",
    });
  }

  for (const envKey of envKeys) {
    resources.push({
      uri: `infra://${id}/topology-${envKey}.json`,
      name: `${id}-topology-${envKey}.json`,
      description: `Topology nodes & edges for environment "${envKey}"`,
      mimeType: "application/json",
      read: () => JSON.stringify(spec.environments[envKey], null, 2) + "\n",
    });
    resources.push({
      uri: `infra://${id}/diagram-${envKey}.mmd`,
      name: `${id}-diagram-${envKey}.mmd`,
      description: `Mermaid flowchart diagram for environment "${envKey}" (directly readable by models & agents)`,
      mimeType: "text/plain",
      read: () => exportMermaid(spec, { env: envKey }),
    });
  }

  // v2.1 virtual resources: numbered flow walkthroughs + dynamically discovered C4 L3/L4 service internals
  resources.push({
    uri: "infra://flows",
    name: "flows.json",
    description: `Numbered interactive flow walkthroughs across L2 environments and L3 child views for ${spec.project?.name || id}`,
    mimeType: "application/json",
    read: () => {
      const available = listFlows(spec);
      const flows = {};
      for (const f of available) {
        flows[f.key] = getFlowWalkthrough(spec, f.key);
      }
      return JSON.stringify({ project: spec.project?.name || id, availableFlows: available, flows }, null, 2) + "\n";
    },
  });

  for (const [viewId, view] of Object.entries(spec.views || {})) {
    resources.push({
      uri: `infra://internals/${viewId}`,
      name: `internals-${viewId}.json`,
      description: `C4 ${view.level || "L3"} service internals for "${view.title || viewId}" (${view.parentEnv || "env"} -> ${view.parentNodeId || "node"})`,
      mimeType: "application/json",
      read: () => JSON.stringify(getNodeInternals(spec, view.parentEnv, view.parentNodeId, viewId), null, 2) + "\n",
    });
  }

  return resources;
}

const PROMPTS = [
  {
    name: "infra_readiness_review",
    description: "Run a structured pre-production infrastructure readiness audit (blockers, capacity headroom, IAM separation, and data protection/compliance).",
    arguments: [
      { name: "targetCustomerSegment", description: "Target customer segment (e.g. smb-pilot, eu-gdpr, enterprise-soc2, internal)", required: false },
    ],
  },
  {
    name: "infra_cost_scenario",
    description: "Compare monthly infrastructure costs and capacity headroom across all scenarios defined in the loaded spec.",
    arguments: [],
  },
];

/**
 * Zero-dependency local stdio MCP Server (JSON-RPC 2.0, newline-delimited JSON).
 * Full compatibility with MCP clients and openai/mcpfs (tools + resources + prompts).
 */
export function runMcpServer(specPath, { readOnly = true, experimentalAsk = false } = {}) {
  // Only the host selects permissions. They stay fixed across file reloads.
  let spec, loadedStamp;

  // Repeated questions about a large snapshot should not parse it per ID.
  // Include the file identity so atomic replacement invalidates the cache.
  const refreshSpec = (requireCurrent = false) => {
    try {
      const { dev, ino, size, mtimeNs, ctimeNs } = statSync(specPath, { bigint: true });
      const stamp = [dev, ino, size, mtimeNs, ctimeNs].join(":");
      if (stamp === loadedStamp) return;
      spec = loadSpec(specPath);
      loadedStamp = stamp;
    } catch (err) {
      if (!spec) throw err;
      if (requireCurrent) throw new Error("Cannot read the current snapshot. Check the spec and retry.");
      // Other tools retain their existing last-valid-snapshot behavior.
    }
  };
  refreshSpec();

  const send = (msg) => {
    process.stdout.write(JSON.stringify(msg) + "\n");
  };

  const dispatchTool = (name, args = {}) => {
    // Reject before even checking the file timestamp. Arguments supplied
    // by the client cannot change the session mode.
    if (name === "infra_ask" && experimentalAsk !== true) return snapshotError;
    if (readOnly && !snapshotToolAllowed(name, { experimentalAsk })) return snapshotError;
    refreshSpec(readOnly || name === "infra_why_finding" || name === "infra_blast_radius" || name === "infra_path" || name === "infra_ask");
    return dispatchEngineTool(spec, name, args, { readOnly, experimentalAsk });
  };

  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch (err) {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: `Parse error: ${err.message}` } });
      return;
    }

    const { id, method, params } = req;
    if (method === "notifications/initialized" || id === undefined) return;

    try {
      if (method === "initialize") {
        send({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {}, resources: {}, prompts: {}, experimental: { "infra-lens": { readOnly } } },
            serverInfo: { name: "infra-lens", version: SERVER_VERSION },
          },
        });
      } else if (method === "ping") {
        send({ jsonrpc: "2.0", id, result: {} });
      } else if (method === "tools/list") {
        refreshSpec(readOnly);
        send({ jsonrpc: "2.0", id, result: { tools: getToolDefinitions(spec, { readOnly, experimentalAsk }) } });
      } else if (method === "tools/call") {
        // Per MCP spec, tool execution errors are returned inside result.isError = true
        try {
          const data = dispatchTool(params?.name, params?.arguments || {});
          const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
          send({
            jsonrpc: "2.0",
            id,
            result: {
              ...(data === snapshotError ? { isError: true } : {}),
              content: [{ type: "text", text }],
            },
          });
        } catch (toolErr) {
          send({
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: String(toolErr.message || toolErr) }],
            },
          });
        }
      } else if (method === "resources/list") {
        refreshSpec(readOnly);
        const resources = buildResources(spec).map(({ uri, name, description, mimeType }) => ({
          uri, name, description, mimeType,
        }));
        send({ jsonrpc: "2.0", id, result: { resources } });
      } else if (method === "resources/read") {
        refreshSpec(readOnly);
        const uri = params?.uri;
        if (!uri) {
          send({ jsonrpc: "2.0", id, error: { code: -32602, message: "Missing required parameter: uri" } });
          return;
        }
        const found = buildResources(spec).find((r) => r.uri === uri);
        if (!found) {
          send({ jsonrpc: "2.0", id, error: { code: -32002, message: `Resource not found: ${uri}` } });
        } else {
          send({
            jsonrpc: "2.0",
            id,
            result: {
              contents: [{ uri: found.uri, mimeType: found.mimeType, text: found.read() }],
            },
          });
        }
      } else if (method === "prompts/list") {
        send({ jsonrpc: "2.0", id, result: { prompts: PROMPTS } });
      } else if (method === "prompts/get") {
        refreshSpec(readOnly);
        const pname = params?.name;
        const known = PROMPTS.find((p) => p.name === pname);
        if (!known) {
          send({ jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown prompt: ${pname}` } });
          return;
        }
        const seg = params?.arguments?.targetCustomerSegment || "target production segment";
        const scenarioNames = (spec.costModel?.scenarios || []).map((s) => s.label || s.id).join(", ") || "defined spec tiers";
        const text = pname === "infra_cost_scenario"
          ? `Compare monthly infrastructure costs and capacity headroom for ${spec.project?.name || "this project"} across scenarios (${scenarioNames}) using infra_cost and infra_capacity.`
          : `Audit ${spec.project?.name || "this project"} readiness for customer segment "${seg}" by checking infra_findings (critical/high), infra_capacity, infra_iam, and infra_compliance.`;
        send({
          jsonrpc: "2.0",
          id,
          result: {
            description: known.description,
            messages: [{ role: "user", content: { type: "text", text } }],
          },
        });
      } else {
        send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
      }
    } catch (err) {
      // Standard JSON-RPC 2.0 internal error for non-tool protocol methods
      send({
        jsonrpc: "2.0",
        id,
        error: {
          code: -32603,
          message: String(err.message || err),
        },
      });
    }
  });
}
