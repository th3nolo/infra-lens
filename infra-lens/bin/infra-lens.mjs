#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  TOOL_DEFINITIONS,
  askSnapshot,
  autoLayoutSpec,
  computeBlastRadius,
  diffEnvironments,
  diffSpecs,
  diffViews,
  estimateCost,
  exportMarkdown,
  exportMermaid,
  exportSingleEnvironment,
  formatScanChangesMarkdown,
  findPath,
  generateTickets,
  getFlowWalkthrough,
  getNodeInternals,
  getToolDefinitions,
  listDrillableNodes,
  listFlows,
  loadSpec,
  loadStoredChanges,
  queryChecklist,
  queryClouds,
  queryCompliance,
  queryFindings,
  queryIam,
  queryNodes,
  queryScaling,
  querySelfHosted,
  saveScanGraph,
  searchSpec,
  simulateCapacity,
  whyFinding,
} from "../src/engine.mjs";
import { buildResources, runMcpServer } from "../src/mcp-server.mjs";
import { firefoxSpec } from "../src/firefox-spec.mjs";
import { scanRepository, VALID_REPO_KINDS } from "../src/scanner.mjs";
import { describeCoverage } from "../src/scan-inputs.mjs";
import { renderStudioHtml } from "../src/ui-template.mjs";
import { TOOL_VERSION as CLI_VERSION } from "../src/scan-provenance.mjs";
import { assessmentView, withAssessment } from "../src/assessment.mjs";
import { resolveGoOrganization, resolveGoRepositories } from "../src/go-repo-resolver.mjs";
import { goCallSnapshot } from "../src/go-call-snapshot.mjs";
import { discoverRepository } from "../src/repo-discovery.mjs";
import { validateEvidence } from "../src/evidence-integrity.mjs";

import { formatUnmatchedSummary, scanOrganization } from "../src/org-scan.mjs";
import { chromiumSpec } from "../src/chromium-spec.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

function resolveSpecPath(flags) {
  if (flags.spec) return resolve(flags.spec);
  if (process.env.INFRA_LENS_SPEC) return resolve(process.env.INFRA_LENS_SPEC);
  const candidates = [
    resolve(process.cwd(), "infra-spec.json"),
    resolve(process.cwd(), "infra-lens/infra-spec.json"),
  ];
  const found = candidates.find((p) => existsSync(p));
  if (found) return found;
  throw new Error(
    "No infra-spec.json found. Pass --spec <path/to/spec.json>, set INFRA_LENS_SPEC, or create ./infra-spec.json via `infra-lens scan <repoPath> --out infra-spec.json`.",
  );
}

function parseBoolFlag(val, fallback) {
  if (val === undefined) return fallback;
  if (typeof val === "boolean") return val;
  const s = String(val).trim().toLowerCase();
  if (["false", "0", "no", "off"].includes(s)) return false;
  if (["true", "1", "yes", "on"].includes(s)) return true;
  return fallback;
}

function parseNumFlag(val) {
  if (val === undefined || val === null || val === "") return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

function costOptions(spec, merged) {
  const costParams = {};
  if (merged.scenario) costParams.scenario = merged.scenario;
  if (merged.tier) costParams.tier = merged.tier;
  const boolean = value => {
    const parsed = parseBoolFlag(value, undefined);
    if (parsed === undefined) throw Error("Expected a boolean price input.");
    return parsed;
  };
  if (merged["no-sla"]) costParams.sla = false;
  else if (merged.sla !== undefined) costParams.sla = boolean(merged.sla);
  const pickNum = (...vals) => {
    for (const v of vals) {
      if (v === undefined) continue;
      const n = parseNumFlag(v);
      if (typeof v === "boolean" || n === undefined || n < 0) throw Error("Expected a non-negative numeric price input.");
      return n;
    }
    return undefined;
  };
  const apiInstVal = pickNum(merged.apiInstances, merged["api-instances"], merged.inst);
  if (apiInstVal !== undefined) costParams.apiInstances = apiInstVal;
  const apiCpuVal = pickNum(merged.apiCpu, merged["api-cpu"]);
  if (apiCpuVal !== undefined) costParams.apiCpu = apiCpuVal;
  const workerInstVal = pickNum(merged.workerInstances, merged["worker-instances"]);
  if (workerInstVal !== undefined) costParams.workerInstances = workerInstVal;
  const workerVcpuVal = pickNum(merged.workerVcpu, merged["worker-vcpu"]);
  if (workerVcpuVal !== undefined) costParams.workerVcpu = workerVcpuVal;
  const activeHoursVal = pickNum(merged.activeHours, merged["active-hours"], merged.sseHours, merged["sse-hours"]);
  if (activeHoursVal !== undefined) costParams.activeHours = activeHoursVal;
  const streams = pickNum(merged.concurrentStreams, merged["concurrent-streams"], merged.streams);
  if (streams !== undefined) costParams.concurrentStreams = streams;
  const storageGbVal = pickNum(merged.storageGb, merged["storage-gb"], merged.ssd);
  if (storageGbVal !== undefined) costParams.storageGb = storageGbVal;
  const unitCountVal = pickNum(merged.unitCount, merged["unit-count"], merged.orgs);
  if (unitCountVal !== undefined) costParams.unitCount = unitCountVal;
  if (merged.queueMode ?? merged["queue-mode"] ?? merged.valkey) costParams.queueMode = merged.queueMode ?? merged["queue-mode"] ?? merged.valkey;
  if (merged.stagingMode ?? merged["staging-mode"]) costParams.stagingMode = merged.stagingMode ?? merged["staging-mode"];
  else if (merged.staging !== undefined) costParams.staging = boolean(merged.staging);
  if (merged["no-gcs"] || merged["no-cdn"]) costParams.cdnFrontend = false;
  else if (merged.cdnFrontend !== undefined) costParams.cdnFrontend = boolean(merged.cdnFrontend);
  else if (merged.gcsFrontend !== undefined) costParams.cdnFrontend = boolean(merged.gcsFrontend);
  if (merged.wafEnabled !== undefined || merged.waf !== undefined) costParams.wafEnabled = boolean(merged.wafEnabled ?? merged.waf);
  if (merged.observabilityEnabled !== undefined || merged.obs !== undefined) costParams.observabilityEnabled = boolean(merged.observabilityEnabled ?? merged.obs);
  // Forward arbitrary formula dimensions from JSON or flags
  for (const dim of spec.costModel?.dimensions || []) {
    if (merged[dim.id] !== undefined && costParams[dim.id] === undefined) {
      costParams[dim.id] = dim.type === "slider" || dim.type === "number" ? pickNum(merged[dim.id]) : dim.type === "toggle" ? boolean(merged[dim.id]) : merged[dim.id];
    }
  }
  return costParams;
}

function parseCliArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const raw = token.slice(2);
      const eqIdx = raw.indexOf("=");
      if (eqIdx !== -1) {
        flags[raw.slice(0, eqIdx)] = raw.slice(eqIdx + 1);
      } else {
        const next = argv[i + 1];
        const scanSwitch = ["include-excerpts", "includeExcerpts", "include-vendored", "includeVendored", "include-dependencies", "includeDependencies", "include-non-architecture"].includes(raw);
        if (!next || next.startsWith("--") || (scanSwitch && positionals.length === 1 && parseBoolFlag(next) === undefined)) {
          flags[raw] = true;
        } else {
          flags[raw] = next;
          i++;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { command: positionals[0] || "help", rest: positionals.slice(1), flags };
}

function readJsonInput(flags) {
  if (flags["input-json"]) {
    return JSON.parse(String(flags["input-json"]));
  }
  if (flags.stdin) {
    try {
      const raw = readFileSync(0, "utf8").trim();
      if (raw.startsWith("{")) return JSON.parse(raw);
    } catch {
      // ignore if stdin is unavailable or non-JSON
    }
  }
  return {};
}

function toTsv(rows, columns) {
  const header = columns.join("\t");
  const body = rows.map((r) =>
    columns
      .map((c) => {
        const val = r[c];
        return String(Array.isArray(val) ? val.join(",") : val ?? "").replace(/[\t\r\n]+/g, " ");
      })
      .join("\t"),
  );
  return [header, ...body].join("\n");
}

function emit(data, flags, tsvConfig) {
  if (flags.ndjson) {
    const arr = Array.isArray(data)
      ? data
      : data.findings
        || data.nodes
        || data.drillableNodes
        || data.steps
        || data.internalNodes
        || data.availableFlows
        || data.hits
        || data.providers
        || data.items
        || [data];
    for (const row of arr) process.stdout.write(JSON.stringify(row) + "\n");
    return;
  }
  if (flags.tsv && tsvConfig) {
    process.stdout.write(toTsv(tsvConfig.rows, tsvConfig.columns) + "\n");
    return;
  }
  if (flags.json || !tsvConfig) {
    process.stdout.write(JSON.stringify(data, null, 2) + "\n");
    return;
  }
  process.stdout.write(toTsv(tsvConfig.rows, tsvConfig.columns) + "\n");
}

function printHelp() {
  const lines = [
    `infra-lens v${CLI_VERSION} — Build like MCP, consume like a UNIX CLI (grep / jq / Select-String)`,
    "",
    "Usage: node bin/infra-lens.mjs <command> [options]",
    "",
    "Global options:",
    "  --version, -v       Print infra-lens version",
    "  --spec <path>       Path to infra-spec JSON (or set INFRA_LENS_SPEC / ./infra-spec.json)",
    "  --input-json <json> Pass MCP-style JSON arguments directly (or use --stdin for piped JSON)",
    "  --stdin             Read MCP-style JSON arguments from stdin pipe",
    "  --json              Pretty JSON output",
    "  --ndjson            One JSON object per line (ideal for grep / jq)",
    "  --tsv               Tab-separated output (ideal for awk / cut / grep / Select-String)",
    "",
    "Commands (all accept both kebab-case CLI flags and exact camelCase MCP inputSchema keys):",
    "  nodes               [--env <envKey>] [--status ok|warn|critical] [--repo <name>]",
    "  internals           [--env <envKey>] [--node|--nodeId <id>] [--view|--viewId <viewId>] Inspect C4 L3/L4 service internals (omit node/view to list drillables)",
    "  flow [flowKey]      [--flow <flowKey>] Inspect numbered flow walkthrough steps across L2/L3 views (omit flow to list available flows)",
    "  blast-radius [id]   [--env <envKey>] [--view <viewId>] --node|--nodeId <id> [--json|--ndjson|--tsv] Simulate single-node failure propagation",
    "  path                --from <id> --to <id> [--env <envKey> | --view <viewId>] [--max-hops <n>] Trace a shortest directed path with evidence",
    "  layout              [--out <spec.json>] [--env <envKey>] [--view <viewId>] [--force] Deterministic auto-layout & Liang-Barsky orthogonal edge router",
    "  findings            [--sev critical|high|medium|low] [--repo <name>] [--category <kw>] [--node <id>]",
    "  why <findingId>     --spec <spec.json> Explain one recorded finding without opening the repository",
    "  assess              --spec <snapshot.json> --plan <plan.json> [--out <assessment.json>] Attach profiles and attributed reviews",
    "  Profile filters     --profile <id|all> [--env <environment>] for findings, why, checklist, search, tickets and export-md",
    "  Decision filters    findings [--decision <status>] [--priority <level>] [--include-resolved]",
    "  capacity            [--tier <id>] [--maxInstances|--inst N] [--workerInstances N] [--apiPool|--api N] [--workerPool|--worker N] [--jobPool|--job N] [--rps N --avgDurationMs N] [--serviceCount N --replicasPerService N]",
    "  cost                [--scenario <id>] [--tier <id>] [--sla true|false|--no-sla] [--apiInstances N] [--workerVcpu|--worker-vcpu N] [--activeHours|--sseHours|--sse-hours N] [--stagingMode off|zero|on] [--cdnFrontend|--no-gcs] [--wafEnabled]",
    "  scale               [--tier <id>] [--env <name>] [--profile <id>] Scaling plans and measured results",
    "  clouds              [--cloud <providerId>] Multi-cloud + scale-to-zero analysis",
    "  iam                 ILB decision verdict, separation principles, and Service Accounts",
    "  compliance          [--area all|gdpr|dsar|reprocessing|customers|contracts]",
    "  checklist           [--status pending|done]",
    "  search <query>      [--query <text>] Full-text grep-friendly search across the entire infra spec",
    "  diff                --from|--fromEnv <envA> --to|--toEnv <envB> OR --fromView <viewA> --toView <viewB> [--out <diff.json>]",
    "  export-env          --env <envKey> [--out <env.json>]",
    "  tickets             [--format json|jira-csv|linear-csv|md] [--owner operator|maintainer|reviewer] [--scope deployment|upstream|review] [--work-type verification|hardening|defect|review] [--sev ...] [--repo ...] [--from|--fromEnv <A> --to|--toEnv <B>] [--out <file>]",
    "  self-hosted         Inspect self-hosted/bare-metal playbook & cloud graduation triggers",
    `  scan [repoPath]     [--repoPath <dir>] [--name|--projectName <project>] [--org|--orgName <org>] [--kind ${VALID_REPO_KINDS.join("|")}] [--include-excerpts] [--include-vendored] [--include-dependencies] [--dependency-map <trusted.json>] [--save] [--state <dir>] [--since <prev.json>] [--out <spec.json>]`,
    "  scan-org           --inventory <file.json> [--include-non-architecture] [--out <spec.json>] Join static dependencies from local checkouts",
    "  scan <repoPath> --mode firefox-build --revision <commit> [--build-file <path> --build-target <path>] [--out <spec.json>] Pinned Firefox build slice",
    "  repo-discover <repoPath> [--revision <commit>] Inventory pinned build-file and workspace signals as JSON",
    `  go-resolve          (--catalog <file.json> | --inventory <file.json>) [--from <catalog-id>] [--to <versioned-id>] [--import <exact-go-package>] [--symbol <exported-func>] [--snapshot] [--out <report.json>]`,
    "  changes             [--project <id>] [--spec <cur.json>] [--previous <prev.json>] [--state <dir>] [--json|--ndjson|--tsv|--md] Diff two persisted repository scan graphs over time",
    "  build-ui            --spec <spec.json> [--out <studio.html>] [--no-compress] Build standalone offline Studio HTML",
    "  export-md           --spec <spec.json> [--out <report.md>] [--full-findings] [--scenario <id> and cost overrides] Group findings above 200 by default",
    "  export-mermaid      --spec <spec.json> [--env <envKey>] [--view <viewId>] [--all] [--direction LR|TD] [--flow <key>] [--fenced] [--out <diagram.mmd>] Export topology as Mermaid flowchart",
    "  chromium-trace <chromiumGit> --revision <sha> (--inventory <file.json> --symbol <name> | --v8 <v8Git> --v8-revision <sha>) [--out <spec.json>]",
    "  materialize         --spec <spec.json> [--out <dir>] Materialize mcpfs-compatible resources/ & tools/ directory",
    "  tools               List MCP tool schemas exposed by this binary",
    "  ask                 --question <text> [--env <key>] --spec <spec.json> Experimental fixed-template snapshot query",
    "  mcp                 --spec <spec.json> [--read-only | --allow-repository] [--experimental-ask] Local stdio MCP server. Snapshot only by default",
  ];
  process.stdout.write(lines.join("\n") + "\n");
}

function buildWrapperHeader(tool, commentPrefix) {
  const props = tool.inputSchema?.properties || {};
  const lines = [
    `${commentPrefix} MCP Tool: ${tool.name}`,
    `${commentPrefix} ${tool.description}`,
  ];
  const entries = Object.entries(props);
  if (entries.length > 0) {
    lines.push(`${commentPrefix} Options (CLI flags, --input-json '{...}', or --stdin with piped JSON):`);
    for (const [k, v] of entries) {
      const req = (tool.inputSchema?.required || []).includes(k) ? " [required]" : "";
      const en = v.enum ? ` (${v.enum.join("|")})` : "";
      lines.push(`${commentPrefix}   --${k} <${v.type || "string"}>${en}${req}${v.description ? ` — ${v.description}` : ""}`);
    }
  }
  return lines.join("\n");
}

const { command, rest, flags } = parseCliArgs(process.argv.slice(2));
const effectiveCommand = flags.version ? "--version" : command;
const jsonIn = effectiveCommand !== "mcp" ? readJsonInput({ ...flags, command: effectiveCommand }) : {};
const merged = { ...jsonIn, ...flags };

try {
  switch (effectiveCommand) {
    case "version":
    case "--version":
    case "-v":
      process.stdout.write(`infra-lens v${CLI_VERSION}\n`);
      break;

    case "help":
    case "--help":
    case "-h":
      printHelp();
      break;

    case "tools": {
      let defs = TOOL_DEFINITIONS;
      try {
        if (merged.spec || process.env.INFRA_LENS_SPEC) defs = getToolDefinitions(loadSpec(resolveSpecPath(merged)), { experimentalAsk: flags["experimental-ask"] === true });
      } catch {}
      process.stdout.write(JSON.stringify(defs, null, 2) + "\n");
      break;
    }

    case "mcp": {
      const allow = merged["allow-repository"] ?? merged.allowRepository;
      const readOnly = merged["read-only"] ?? merged.readOnly;
      if (allow !== undefined && readOnly !== undefined) throw Error("Cannot combine --read-only and --allow-repository.");
      if (allow !== undefined && allow !== true) throw Error("Use --allow-repository as a standalone flag.");
      if (readOnly !== undefined && readOnly !== true) throw Error("Use --read-only as a standalone flag.");
      const experimentalAsk = flags["experimental-ask"];
      if (experimentalAsk !== undefined && experimentalAsk !== true) throw Error("Use --experimental-ask as a standalone flag.");
      runMcpServer(resolveSpecPath(merged), { readOnly: allow !== true, experimentalAsk: experimentalAsk === true });
      break;
    }

    case "nodes": {
      const spec = loadSpec(resolveSpecPath(merged));
      const res = queryNodes(spec, { env: merged.env, status: merged.status, repo: merged.repo });
      emit(res, merged, { rows: res.nodes, columns: ["id", "status", "repo", "label", "sub", "badge", "notes"] });
      break;
    }

    case "internals": {
      const spec = loadSpec(resolveSpecPath(merged));
      const nodeId = merged.node ?? merged.nodeId;
      const viewId = merged.view ?? merged.viewId;
      if (!nodeId && !viewId) {
        const drillableNodes = listDrillableNodes(spec, merged.env);
        const res = { project: spec.project?.name || "Project", count: drillableNodes.length, drillableNodes };
        emit(res, merged, {
          rows: drillableNodes,
          columns: ["env", "nodeId", "label", "childViewId", "level", "internalNodeCount", "internalEdgeCount"],
        });
      } else {
        const res = getNodeInternals(spec, merged.env, nodeId, viewId);
        const rows = [...res.internalNodes, ...res.boundaryNodes].map((n) => ({
          ...n,
          kind: n.external ? "external" : "internal",
        }));
        emit(res, merged, {
          rows,
          columns: ["id", "kind", "status", "label", "sub", "badge", "notes"],
        });
      }
      break;
    }

    case "flow": {
      const spec = loadSpec(resolveSpecPath(merged));
      const flowKey = merged.flow ?? rest[0];
      if (!flowKey) {
        const availableFlows = listFlows(spec);
        const res = { project: spec.project?.name || "Project", count: availableFlows.length, availableFlows };
        emit(res, merged, {
          rows: availableFlows,
          columns: ["key", "title", "stepCount", "description"],
        });
      } else {
        const res = getFlowWalkthrough(spec, flowKey);
        emit(res, merged, {
          rows: res.steps,
          columns: ["step", "viewId", "viewLevel", "from", "to", "label", "note"],
        });
      }
      break;
    }

    case "layout": {
      const spec = loadSpec(resolveSpecPath(merged));
      const laidOut = autoLayoutSpec(spec, {
        env: merged.env,
        view: merged.view,
        force: parseBoolFlag(merged.force, false),
      });
      if (merged.out) {
        const outPath = resolve(merged.out);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, JSON.stringify(laidOut, null, 2) + "\n", "utf8");
        const envCount = Object.keys(laidOut.environments || {}).length;
        const viewCount = Object.keys(laidOut.views || {}).length;
        process.stdout.write(`Wrote auto-laid-out infra spec to ${outPath} (${envCount} envs, ${viewCount} child views)\n`);
      } else {
        process.stdout.write(JSON.stringify(laidOut, null, 2) + "\n");
      }
      break;
    }

    case "ask": {
      const result = askSnapshot(loadSpec(resolveSpecPath(merged)), { question: merged.question, env: merged.env });
      process.stdout.write(JSON.stringify(result, null, merged.ndjson ? 0 : 2) + "\n");
      break;
    }

    case "path": {
      const { from, to, env, view } = merged;
      const limit = flags["max-hops"] ?? flags.maxHops;
      const maxHops = limit === undefined ? jsonIn.maxHops
        : typeof limit === "string" && /^\d+$/.test(limit) ? Number(limit) : NaN;
      const result = findPath(loadSpec(resolveSpecPath(merged)), { from, to, env, view, maxHops });
      process.stdout.write(JSON.stringify(result, null, merged.ndjson ? 0 : 2) + "\n");
      break;
    }

    case "blast-radius": {
      const spec = loadSpec(resolveSpecPath(merged));
      const nodeId = merged.node ?? merged.nodeId ?? rest[0];
      if (!nodeId) {
        throw new Error("Missing required --node <nodeId> (or --nodeId <nodeId>) for blast-radius.");
      }
      const viewKey = merged.view ?? merged.env ?? spec.defaultEnv ?? Object.keys(spec.environments || {})[0];
      const res = computeBlastRadius(spec, viewKey, nodeId);
      if (merged.ndjson || merged.tsv) {
        const unverified = new Set(res.notVerified);
        const rows = res.found ? [
          { ...res.origin, impact: "origin", hop: 0, direction: "origin", via: "", edgeLabel: "" },
          ...res.directImpacted.map(x => ({ ...x, impact: "direct" })),
          ...res.transitiveImpacted.map(x => ({ ...x, impact: "transitive" })),
        ] : [];
        for (const row of rows) {
          row.notVerified = unverified.has(row.id);
          if (merged.ndjson) process.stdout.write(JSON.stringify(row) + "\n");
          else {
            const ref = row.evidence || row.reference;
            row.citation = ref ? ref.file + ":" + ref.line : "";
            row.findings = row.findings.map(f => f.id + ":" + f.sev);
          }
        }
        if (!merged.ndjson) process.stdout.write(toTsv(rows, [
          "id", "impact", "hop", "direction", "via", "status", "label", "edgeLabel",
          "citation", "inferred", "reason", "owner", "findings", "notVerified",
        ]) + "\n");
      } else {
        process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      }
      break;
    }

    case "assess": {
      const specPath = resolveSpecPath(merged);
      if (typeof merged.plan !== "string") throw Error("Provide a deployment plan with --plan <path>.");
      const plan = JSON.parse(readFileSync(resolve(merged.plan), "utf8"));
      const result = withAssessment(loadSpec(specPath), plan);
      const verification = validateEvidence(result);
      if (verification.errors.length) throw Error(verification.errors.join("\n"));
      const output = JSON.stringify(result, null, 2) + "\n";
      if (merged.out) {
        const destination = resolve(merged.out);
        if ([specPath, merged.plan].some(p => resolve(p) === destination)) throw Error("Write the assessment to a separate file.");
        mkdirSync(dirname(destination), { recursive: true });
        writeFileSync(destination, output, "utf8");
        process.stdout.write("Saved " + plan.profiles.length + " deployment profile(s) to " + destination + "\n");
      } else process.stdout.write(output);
      break;
    }

    case "why": {
      const ids = [merged.findingId, merged["finding-id"], ...rest].filter(x => x !== undefined);
      if (ids.length !== 1) throw new Error("Supply exactly one findingId.");
      emit(whyFinding(loadSpec(resolveSpecPath(merged)), ids[0], merged), merged);
      break;
    }

    case "findings": {
      const specArg = merged.spec || (rest[0] && existsSync(resolve(rest[0])) ? rest[0] : undefined);
      const spec = loadSpec(resolveSpecPath({ ...merged, ...(specArg ? { spec: specArg } : {}) }));
      const res = queryFindings(spec, { ...merged, category: merged.category || merged.cat,
        includeResolved: parseBoolFlag(merged["include-resolved"] ?? merged.includeResolved, false) });
      const rows = (res.findings || []).map((f) => {
        const ev = f.evidence;
        const evCol = ev?.kind === "present"
          ? `${ev.file}:${ev.line}`
          : ev?.kind === "absent"
            ? `${f.file || ev.file || "Project scope"} (absent in ${ev.scope?.fileCount ?? 0} files)`
            : f.file;
        return { ...f, evidence: evCol, guidance: f.operationReview?.summary, decision: f.assessment?.status || "unknown", priority: f.assessment?.priority || f.sev, check: f.assessment?.check || f.fix };
      });
      const columns = ["id", "sev", "repo", "category", "title", "evidence", "fix", "decision", "priority", "check"];
      if (rows.some(row => row.guidance)) columns.push("guidance");
      emit(res, merged, { rows, columns });
      break;
    }

    case "capacity": {
      const spec = loadSpec(resolveSpecPath(merged));
      const res = simulateCapacity(spec, {
        tier: merged.tier,
        maxInstances: parseNumFlag(merged.maxInstances ?? merged.inst),
        workerInstances: parseNumFlag(merged.workerInstances ?? merged["worker-instances"]),
        apiPool: parseNumFlag(merged.apiPool ?? merged.api),
        workerPool: parseNumFlag(merged.workerPool ?? merged.worker),
        jobPool: parseNumFlag(merged.jobPool ?? merged.job),
        listenConnectionsPerApi: parseNumFlag(merged.listenConnectionsPerApi),
        rps: parseNumFlag(merged.rps),
        avgDurationMs: parseNumFlag(merged.avgDurationMs ?? merged["avg-duration-ms"]),
        burstFactor: parseNumFlag(merged.burstFactor ?? merged["burst-factor"]),
        queueWorkers: parseNumFlag(merged.queueWorkers ?? merged["queue-workers"]),
        serviceCount: parseNumFlag(merged.serviceCount ?? merged["service-count"]),
        replicasPerService: parseNumFlag(merged.replicasPerService ?? merged["replicas-per-service"]),
        cpuPerPod: parseNumFlag(merged.cpuPerPod ?? merged["cpu-per-pod"]),
        surgePct: parseNumFlag(merged.surgePct ?? merged["surge-pct"]),
        demand: parseNumFlag(merged.demand),
        burstMultiplier: parseNumFlag(merged.burstMultiplier),
      });
      emit(res, { ...merged, json: !merged.ndjson });
      break;
    }

    case "cost": {
      const spec = loadSpec(resolveSpecPath(merged));
      const costParams = costOptions(spec, merged);
      const res = estimateCost(spec, costParams);
      emit(res, { ...merged, json: !merged.ndjson });
      break;
    }

    case "scale": {
      const spec = loadSpec(resolveSpecPath(merged));
      const res = queryScaling(spec, { tier: merged.tier, env: merged.env, profile: merged.profile });
      emit(res, { ...merged, json: !merged.tsv && !merged.ndjson }, merged.tsv ? { rows: res.statelessMatrix, columns: ["component", "classification", "horizontalReady", "blocker"] } : null);
      break;
    }

    case "clouds": {
      const spec = loadSpec(resolveSpecPath(merged));
      const res = queryClouds(spec, { cloud: merged.cloud });
      emit(res, merged, { rows: res.providers, columns: ["id", "name", "monthlyEst", "scaleToZero", "verdict"] });
      break;
    }

    case "iam": {
      const spec = loadSpec(resolveSpecPath(merged));
      const res = queryIam(spec);
      emit(res, merged, { rows: res.serviceAccounts, columns: ["name", "workload", "roles", "secrets", "mustNotHave"] });
      break;
    }

    case "compliance": {
      const spec = loadSpec(resolveSpecPath(merged));
      const res = queryCompliance(spec, { area: merged.area });
      emit(res, { ...merged, json: !merged.ndjson });
      break;
    }

    case "checklist": {
      const spec = loadSpec(resolveSpecPath(merged));
      const res = queryChecklist(spec, merged);
      emit(res, merged, { rows: res.items, columns: ["id", "tag", "done", "label"] });
      break;
    }

    case "search": {
      const spec = loadSpec(resolveSpecPath(merged));
      const query = rest.join(" ") || merged.query || "";
      const res = searchSpec(assessmentView(spec, merged), query);
      emit(res, merged, { rows: res.hits, columns: ["kind", "scope", "id", "status", "title", "detail"] });
      break;
    }

    case "diff": {
      const spec = loadSpec(resolveSpecPath(merged));
      const isViewDiff = Boolean(merged.fromView || merged.toView || merged["from-view"] || merged["to-view"] || merged.viewDiff);
      const res = isViewDiff
        ? diffViews(
            spec,
            merged.fromView ?? merged["from-view"] ?? merged.from ?? merged.fromEnv,
            merged.toView ?? merged["to-view"] ?? merged.to ?? merged.toEnv,
          )
        : diffEnvironments(spec, merged.from ?? merged.fromEnv, merged.to ?? merged.toEnv);
      if (merged.out) {
        const outPath = resolve(merged.out);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, JSON.stringify(res, null, 2), "utf8");
        const label = isViewDiff ? `${res.fromView.key} -> ${res.toView.key}` : `${res.fromEnv.key} -> ${res.toEnv.key}`;
        process.stdout.write(`Exported ${isViewDiff ? "view" : "env"} diff (${label}) to ${outPath}\n`);
      } else {
        process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      }
      break;
    }

    case "export-env": {
      const spec = loadSpec(resolveSpecPath(merged));
      const res = exportSingleEnvironment(spec, merged.env);
      if (merged.out) {
        const outPath = resolve(merged.out);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, JSON.stringify(res, null, 2), "utf8");
        process.stdout.write(`Exported single environment "${res.environmentKey}" to ${outPath}\n`);
      } else {
        process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      }
      break;
    }

    case "tickets": {
      const spec = loadSpec(resolveSpecPath(merged));
      const fmt = merged.format || "json";
      const res = generateTickets(spec, {
        owner: merged.owner, scope: merged.scope, workType: merged.workType ?? merged["work-type"],
        sev: merged.sev,
        profile: merged.profile, env: merged.env,
        repo: merged.repo,
        fromEnv: merged.from ?? merged.fromEnv,
        toEnv: merged.to ?? merged.toEnv,
        format: fmt,
      });
      const text = typeof res === "string" ? res : JSON.stringify(res, null, 2) + "\n";
      if (merged.out) {
        const outPath = resolve(merged.out);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, text, "utf8");
        process.stdout.write(`Exported tickets (${fmt}) to ${outPath}\n`);
      } else {
        process.stdout.write(text);
      }
      break;
    }

    case "self-hosted": {
      const spec = loadSpec(resolveSpecPath(merged));
      const res = querySelfHosted(spec);
      emit(res, { ...merged, json: !merged.ndjson });
      break;
    }

    case "repo-discover": {
      if (rest.length !== 1) throw Error("Pass exactly one local Git root.");
      process.stdout.write(JSON.stringify(discoverRepository(resolve(rest[0]), merged.revision), null, 2) + "\n");
      break;
    }

    case "go-resolve": {
      if ([merged.catalog, merged.inventory].filter(value => value !== undefined).length !== 1 ||
          typeof (merged.catalog ?? merged.inventory) !== "string" || !(merged.catalog ?? merged.inventory)) {
        throw Error("Pass exactly one of --catalog <file.json> or --inventory <file.json>.");
      }
      if (merged.inventory && merged.from !== undefined) throw Error("Use --from with --catalog.");
      const location = resolve(merged.catalog ?? merged.inventory);
      const input = JSON.parse(readFileSync(location, "utf8"));
      const options = { from: merged.from, to: merged.to, importPath: merged.import, symbol: merged.symbol };
      const result = (merged.inventory ? resolveGoOrganization : resolveGoRepositories)(
        input, dirname(location), options);
      const json = JSON.stringify(parseBoolFlag(merged.snapshot, false) ? goCallSnapshot(result) : result, null, 2) + "\n";
      if (merged.out) writeFileSync(resolve(merged.out), json, "utf8");
      else process.stdout.write(json);
      break;
    }

    case "scan-org": {
      if (rest.length || typeof merged.inventory !== "string" || !merged.inventory) {
        throw Error("Pass --inventory <file.json> with local Git checkouts.");
      }
      const location = resolve(merged.inventory);
      const result = scanOrganization(JSON.parse(readFileSync(location, "utf8")), dirname(location), {
        includeNonArchitecture: parseBoolFlag(merged["include-non-architecture"], false),
      });
      if (!merged.json && !merged.ndjson) process.stderr.write(formatUnmatchedSummary(result.org.unmatchedSummary));
      const json = JSON.stringify(result, null, merged.ndjson ? 0 : 2) + "\n";
      if (merged.out) {
        const output = resolve(merged.out);
        mkdirSync(dirname(output), { recursive: true });
        writeFileSync(output, json, "utf8");
      } else process.stdout.write(json);
      break;
    }

    case "scan": {
      const target = merged.repoPath || rest[0] || ".";
      if (merged.mode === "discover") {
        const data = JSON.stringify(discoverRepository(resolve(target), merged.revision), null, 2) + "\n";
        if (merged.out) writeFileSync(resolve(merged.out), data, "utf8");
        else process.stdout.write(data);
        break;
      }
      if (merged.mode === "firefox-build") {
        const spec = firefoxSpec(target, {
          revision: merged.revision, buildFile: merged["build-file"] ?? merged.buildFile,
          buildTarget: merged["build-target"] ?? merged.buildTarget,
          projectName: merged.projectName || merged.name, orgName: merged.orgName || merged.org,
        });
        const json = JSON.stringify(spec, null, 2) + "\n";
        if (merged.out) writeFileSync(resolve(merged.out), json, "utf8");
        else process.stdout.write(json);
        break;
      }
      if ((merged.mode !== undefined && merged.mode !== "scan") || merged.revision !== undefined) {
        throw new Error("Use --mode discover for a pinned revision, or --mode scan for an ordinary scan.");
      }
      let scanned = scanRepository(target, merged.projectName || merged.name, merged.orgName || merged.org, {
        kind: merged.kind,
        includeExcerpts: parseBoolFlag(merged["include-excerpts"] ?? merged.includeExcerpts, false),
        includeVendored: parseBoolFlag(merged["include-vendored"] ?? merged.includeVendored, false),
        includeDependencies: parseBoolFlag(merged["include-dependencies"] ?? merged.includeDependencies, false),
        dependencyMap: merged["dependency-map"] ? JSON.parse(readFileSync(resolve(merged["dependency-map"]), "utf8")) : undefined,
      });
      const { coverage } = scanned.project;
      if (coverage.skipped.length) {
        process.stderr.write(`infra-lens: skipped ${coverage.skipped.length} of ${coverage.total} files (see project.coverage in the spec)\n`);
      }
      let savedInfo = null;
      if (parseBoolFlag(merged.save, false)) {
        savedInfo = saveScanGraph(scanned, target, {
          stateDir: merged.state || merged.stateDir,
          sincePath: merged.since,
        });
        // Keep the absolute checkout path in private history only.
        const { repoPath, ...scanMeta } = savedInfo.spec.scanMeta;
        scanned = { ...savedInfo.spec, scanMeta };
      } else if (merged.since) {
        const prev = loadSpec(merged.since);
        scanned.changesSincePrevious = diffSpecs(prev, scanned);
      }
      if (merged.out) {
        const outPath = resolve(merged.out);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, JSON.stringify(scanned, null, 2) + "\n", "utf8");
        const rulesApplied = (scanned.project?.appliedRules?.applied || []).join(", ") || "none";
        const deltaNote = scanned.changesSincePrevious
          ? `, delta: ${scanned.changesSincePrevious.summary.totalChanges} change(s)`
          : "";
        const saveNote = savedInfo ? `, saved: ${savedInfo.graphPath}` : "";
        process.stdout.write(
          `Wrote scanned infra spec to ${outPath} (kind=${scanned.project.kind}, rules=[${rulesApplied}], ${scanned.findings.length} findings, ${scanned.environments.detected.nodes.length} nodes${deltaNote}${saveNote}). ${describeCoverage(coverage)}\n`,
        );
      } else if (savedInfo && !merged.json) {
        const rulesApplied = (scanned.project?.appliedRules?.applied || []).join(", ") || "none";
        const deltaNote = savedInfo.changes
          ? `, delta: ${savedInfo.changes.summary.totalChanges} change(s) vs previous`
          : ", initial baseline saved";
        process.stdout.write(
          `Saved scanned graph to ${savedInfo.graphPath} (kind=${scanned.project.kind}, rules=[${rulesApplied}], ${scanned.findings.length} findings, ${scanned.environments.detected.nodes.length} nodes${deltaNote}). ${describeCoverage(coverage)}\n`,
        );
      } else {
        process.stdout.write(JSON.stringify(scanned, null, 2) + "\n");
      }
      break;
    }

    case "changes": {
      const specPathArg = merged.spec || (rest[0] && existsSync(resolve(rest[0])) ? rest[0] : undefined);
      const specObj = specPathArg ? loadSpec(specPathArg) : null;
      const projectId =
        merged.project ||
        merged.projectId ||
        merged["project-id"] ||
        specObj?.project?.id ||
        (!specPathArg && rest[0] ? rest[0] : undefined);
      const delta = loadStoredChanges({
        spec: specObj,
        projectId,
        stateDir: merged.state || merged.stateDir,
        previousPath: merged.previous || merged.previousPath || merged.since,
        currentPath: merged.current || merged.currentPath || specPathArg,
      });
      if (merged.md || merged.format === "md") {
        process.stdout.write(formatScanChangesMarkdown(delta) + "\n");
      } else if (merged.tsv || merged.ndjson) {
        const rows = [
          ...delta.addedNodes.map((n) => ({ change: "added_node", id: n.id, detail: n.label })),
          ...delta.removedNodes.map((n) => ({ change: "removed_node", id: n.id, detail: n.label })),
          ...delta.changedNodes.map((n) => ({ change: "changed_node", id: n.id, detail: n.changes.map((c) => `${c.field}:${c.from}->${c.to}`).join("; ") })),
          ...delta.newFindings.map((f) => ({ change: "new_finding", id: f.id, detail: `${f.sev} ${f.title} (${f.file || "Project scope"})` })),
          ...delta.resolvedFindings.map((f) => ({ change: "resolved_finding", id: f.id, detail: `${f.sev} ${f.title}` })),
        ];
        emit(delta, merged, { rows, columns: ["change", "id", "detail"] });
      } else {
        process.stdout.write(JSON.stringify(delta, null, 2) + "\n");
      }
      break;
    }

    case "build-ui": {
      const spec = loadSpec(resolveSpecPath(merged));
      if (merged.profile) {
        assessmentView(spec, { profile: merged.profile });
        if (spec.assessmentPlan) spec.assessmentPlan.defaultProfile = merged.profile;
      }
      const html = renderStudioHtml(spec, {
        compress: !parseBoolFlag(merged["no-compress"] ?? merged.noCompress, false),
        onLargeSpec: bytes => process.stderr.write(`infra-lens: large Studio payload (${(bytes / 1048576).toFixed(1)} MiB before compression)\n`),
      });
      const outPath = resolve(merged.out || join(__dirname, "../dist", `${spec.project.id || "infra"}-studio.html`));
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, html, "utf8");
      process.stdout.write(`Built standalone offline Infra Studio HTML at ${outPath}\n`);
      break;
    }

    case "export-md": {
      const spec = loadSpec(resolveSpecPath(merged));
      const md = exportMarkdown(spec, { profile: merged.profile, env: merged.env, cost: costOptions(spec, merged), fullFindings: parseBoolFlag(merged["full-findings"] ?? merged.fullFindings, false) });
      if (merged.out) {
        const outPath = resolve(merged.out);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, md, "utf8");
        process.stdout.write(`Exported Markdown report to ${outPath}\n`);
      } else {
        process.stdout.write(md + "\n");
      }
      break;
    }

    case "export-mermaid":
    case "mermaid": {
      const spec = loadSpec(resolveSpecPath(merged));
      const mmd = exportMermaid(spec, {
        env: merged.env,
        view: merged.view ?? merged.viewId,
        all: parseBoolFlag(merged.all, false),
        direction: merged.direction || merged.dir || "LR",
        flow: merged.flow,
        fenced: parseBoolFlag(merged.fenced, false),
      });
      if (merged.out) {
        const outPath = resolve(merged.out);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, mmd, "utf8");
        process.stdout.write(`Exported Mermaid diagram to ${outPath}\n`);
      } else if (merged.json) {
        process.stdout.write(JSON.stringify({ mermaid: mmd }, null, 2) + "\n");
      } else {
        process.stdout.write(mmd);
      }
      break;
    }

    case "materialize": {
      const specPath = resolveSpecPath(merged);
      const spec = loadSpec(specPath);
      const outDir = resolve(merged.out || join(__dirname, "../.mcpfs"));
      const resDir = join(outDir, "resources");
      const toolsDir = join(outDir, "tools");
      mkdirSync(resDir, { recursive: true });
      mkdirSync(toolsDir, { recursive: true });

      const resources = buildResources(spec);
      for (const r of resources) {
        writeFileSync(join(resDir, r.name), r.read(), "utf8");
      }
      const cliRel = relative(toolsDir, resolve(__dirname, "infra-lens.mjs")).replace(/\\/g, "/");
      const specRel = relative(toolsDir, specPath).replace(/\\/g, "/");
      const activeDefs = getToolDefinitions(spec, { experimentalAsk: flags["experimental-ask"] === true });
      const toolMap = {
        infra_nodes: "nodes",
        infra_findings: "findings",
        infra_why_finding: "why",
        infra_capacity: "capacity",
        infra_cost: "cost",
        infra_scale: "scale",
        infra_clouds: "clouds",
        infra_iam: "iam",
        infra_compliance: "compliance",
        infra_search: "search",
        infra_diff: "diff",
        get_service_internals: "internals",
        get_flow_walkthrough: "flow",
        infra_tickets: "tickets",
        infra_self_hosted: "self-hosted",
        infra_scan_repo: "scan",
        infra_layout: "layout",
        infra_blast_radius: "blast-radius",
        infra_path: "path",
        infra_ask: "ask",
        infra_export_mermaid: "export-mermaid",
        infra_changes: "changes",
      };
      for (const t of activeDefs) {
        const sub = toolMap[t.name] || "help";
        const specFlagSh = t.name === "infra_scan_repo" ? "" : ` --spec "$DIR/${specRel}"`;
        const specFlagPs = t.name === "infra_scan_repo" ? "" : ` --spec "$PSScriptRoot/${specRel}"`;
        const sh = `#!/usr/bin/env bash\n${buildWrapperHeader(t, "#")}\nDIR="$(cd "$(dirname "$0")" && pwd)"\nexec node "$DIR/${cliRel}" ${sub}${specFlagSh} "$@"\n`;
        const ps1 = `${buildWrapperHeader(t, "#")}\nnode "$PSScriptRoot/${cliRel}" ${sub}${specFlagPs} @args\n`;
        writeFileSync(join(toolsDir, `${t.name}.sh`), sh, "utf8");
        writeFileSync(join(toolsDir, `${t.name}.ps1`), ps1, "utf8");
      }
      writeFileSync(
        join(outDir, "index.json"),
        JSON.stringify(
          {
            format: "mcpfs-compatible-vfs",
            version: CLI_VERSION,
            project: spec.project.name,
            resources: resources.map(({ uri, name, mimeType, description }) => ({ uri, file: `resources/${name}`, mimeType, description })),
            tools: activeDefs.map((t) => ({
              name: t.name,
              sh: `tools/${t.name}.sh`,
              ps1: `tools/${t.name}.ps1`,
              description: t.description,
              inputSchema: t.inputSchema,
            })),
          },
          null,
          2,
        ),
        "utf8",
      );
      process.stdout.write(`Materialized mcpfs-compatible directory at ${outDir} (${resources.length} resources, ${activeDefs.length} tools)\n`);
      break;
    }

    case "chromium-trace": {
      if (rest.length !== 1) throw Error("Pass exactly one Chromium Git root.");
      const result = chromiumSpec(rest[0], merged.v8, merged.revision, merged["v8-revision"],
        { inventory: merged.inventory, symbol: merged.symbol });
      if (!result.environments) {
        process.stdout.write(JSON.stringify(result, null, 2) + "\n");
        process.exitCode = 2;
        break;
      }
      const json = JSON.stringify(result, null, 2) + "\n";
      if (merged.out) writeFileSync(resolve(merged.out), json, "utf8");
      else process.stdout.write(json);
      break;
    }

    default:
      process.stderr.write(`Unknown command: ${command}\n`);
      printHelp();
      process.exitCode = 1;
  }
} catch (err) {
  process.stderr.write(`Error: ${err.message}\n`);
  process.exitCode = 1;
}
