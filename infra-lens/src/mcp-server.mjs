import { createInterface } from "node:readline";
import {
  TOOL_DEFINITIONS,
  diffEnvironments,
  estimateCost,
  exportMarkdown,
  generateTickets,
  getToolDefinitions,
  loadSpec,
  queryChecklist,
  queryClouds,
  queryCompliance,
  queryFindings,
  queryIam,
  queryNodes,
  queryScaling,
  querySelfHosted,
  searchSpec,
  simulateCapacity,
} from "./engine.mjs";
import { scanRepository } from "./scanner.mjs";

export const SERVER_VERSION = "2.0.0";

/**
 * Builds the virtual MCP resource catalog (compatible with openai/mcpfs VFS mounts).
 * Each resource maps cleanly to a readable file under `resources/` when mounted via mcpfs.
 */
export function buildResources(spec) {
  const id = spec.project?.id || "project";
  const envKeys = Object.keys(spec.environments || {});

  const resources = [
    {
      uri: `infra://${id}/summary.md`,
      name: `${id}-summary.md`,
      description: `Full Markdown infrastructure analysis for ${spec.project?.name || id}`,
      mimeType: "text/markdown",
      read: () => exportMarkdown(spec),
    },
    {
      uri: `infra://${id}/findings.ndjson`,
      name: `${id}-findings.ndjson`,
      description: "All audited infrastructure findings (1 JSON object per line — ideal for grep/jq)",
      mimeType: "application/x-ndjson",
      read: () => (spec.findings || []).map((f) => JSON.stringify(f)).join("\n") + "\n",
    },
    {
      uri: `infra://${id}/findings.tsv`,
      name: `${id}-findings.tsv`,
      description: "Tab-separated findings table (ideal for awk/cut/grep)",
      mimeType: "text/tab-separated-values",
      read: () => {
        const cols = ["id", "sev", "repo", "category", "title", "file", "fix"];
        const rows = (spec.findings || []).map((f) => cols.map((c) => String(f[c] ?? "").replace(/[\t\r\n]+/g, " ")).join("\t"));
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

  for (const envKey of envKeys) {
    resources.push({
      uri: `infra://${id}/topology-${envKey}.json`,
      name: `${id}-topology-${envKey}.json`,
      description: `Topology nodes & edges for environment "${envKey}"`,
      mimeType: "application/json",
      read: () => JSON.stringify(spec.environments[envKey], null, 2) + "\n",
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
export function runMcpServer(specPath) {
  let spec = loadSpec(specPath);

  const refreshSpec = () => {
    try {
      spec = loadSpec(specPath);
    } catch {
      // keep last valid spec
    }
  };

  const send = (msg) => {
    process.stdout.write(JSON.stringify(msg) + "\n");
  };

  const dispatchTool = (name, args = {}) => {
    refreshSpec();
    switch (name) {
      case "infra_nodes": return queryNodes(spec, args);
      case "infra_findings": return queryFindings(spec, args);
      case "infra_capacity": return simulateCapacity(spec, args);
      case "infra_cost": return estimateCost(spec, args);
      case "infra_scale": return queryScaling(spec);
      case "infra_clouds": return queryClouds(spec, args);
      case "infra_iam": return queryIam(spec);
      case "infra_compliance": return queryCompliance(spec, args);
      case "infra_search": return searchSpec(spec, args.query);
      case "infra_diff": return diffEnvironments(spec, args.fromEnv, args.toEnv);
      case "infra_tickets": return generateTickets(spec, args);
      case "infra_self_hosted": return querySelfHosted(spec);
      case "infra_scan_repo": return scanRepository(args.repoPath, args.projectName, args.orgName);
      default:
        throw new Error(`Unknown MCP tool: ${name}`);
    }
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
            capabilities: { tools: {}, resources: {}, prompts: {} },
            serverInfo: { name: "infra-lens", version: SERVER_VERSION },
          },
        });
      } else if (method === "ping") {
        send({ jsonrpc: "2.0", id, result: {} });
      } else if (method === "tools/list") {
        refreshSpec();
        send({ jsonrpc: "2.0", id, result: { tools: getToolDefinitions(spec) } });
      } else if (method === "tools/call") {
        // Per MCP spec, tool execution errors are returned inside result.isError = true
        try {
          const data = dispatchTool(params?.name, params?.arguments || {});
          const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
          send({
            jsonrpc: "2.0",
            id,
            result: {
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
        refreshSpec();
        const resources = buildResources(spec).map(({ uri, name, description, mimeType }) => ({
          uri, name, description, mimeType,
        }));
        send({ jsonrpc: "2.0", id, result: { resources } });
      } else if (method === "resources/read") {
        refreshSpec();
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
        refreshSpec();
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
