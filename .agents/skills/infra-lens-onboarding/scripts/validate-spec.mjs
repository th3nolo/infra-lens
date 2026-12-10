#!/usr/bin/env node
/**
 * Automated validator for any project's infra-spec.json against the
 * Infra Studio & infra-lens v2 contract.
 *
 * Checks:
 *  1. Required top-level metadata, defaultEnv/defaultNode, & domain sections (with notApplicable support)
 *  2. Referential integrity (edges -> nodes, findings -> nodeIds, scenarios -> capacityModel tiers)
 *  3. Visual layout geometry:
 *     - viewBox bounds & soft text-length limits
 *     - node-node overlaps
 *     - edge-label vs node & label-label collisions
 *     - segment-vs-rectangle intersection (edge pts crossing over intermediate nodes!)
 *  4. Build & offline standalone verification:
 *     - renderStudioHtml JS syntax check + ZERO external CDN scripts + `:root` CSS vars present
 *     - simulateCapacity + estimateCost execution check
 *     - exportMarkdown + MCP resources non-empty check
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function findInfraLensDir() {
  const candidates = [
    process.env.INFRA_LENS_DIR,
    resolve(process.cwd(), "infra-lens"),
    resolve(process.cwd(), "../infra-lens"),
    resolve(__dirname, "../../../../infra-lens"),
  ].filter(Boolean);
  return candidates.find((dir) => existsSync(resolve(dir, "src/ui-template.mjs"))) || null;
}

const specArg = process.argv[2];
if (!specArg) {
  console.error("Usage: node validate-spec.mjs <path-to-infra-spec.json> [--strict]");
  process.exit(2);
}

const strict = process.argv.includes("--strict");
const specPath = resolve(specArg);
const errors = [];
const warnings = [];
const err = (msg) => errors.push(msg);
const warn = (msg) => warnings.push(msg);

let spec;
try {
  spec = JSON.parse(readFileSync(specPath, "utf8"));
} catch (e) {
  console.error(`[ERROR] Cannot parse JSON at ${specPath}: ${e.message}`);
  process.exit(1);
}

// Geometry helpers
const rectsOverlap = (a, b, pad = 0) =>
  a.x - pad < b.x + b.w && a.x + a.w + pad > b.x && a.y - pad < b.y + b.h && a.y + a.h + pad > b.y;

/**
 * Checks whether line segment (x1,y1)->(x2,y2) intersects rectangle r (shrunk slightly by inset px).
 */
function segmentIntersectsRect(x1, y1, x2, y2, r, inset = 2) {
  const minX = r.x + inset;
  const maxX = r.x + r.w - inset;
  const minY = r.y + inset;
  const maxY = r.y + r.h - inset;
  if (minX >= maxX || minY >= maxY) return false;

  // Quick bounding box rejection
  if (Math.max(x1, x2) < minX || Math.min(x1, x2) > maxX || Math.max(y1, y2) < minY || Math.min(y1, y2) > maxY) {
    return false;
  }
  // Liang-Barsky clipping
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const checks = [
    [-dx, x1 - minX],
    [dx, maxX - x1],
    [-dy, y1 - minY],
    [dy, maxY - y1],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

// 1. Project metadata & defaults
if (!spec.project?.id || !spec.project?.name) err("project.id and project.name are required.");
if (spec.locale && !["en", "es"].includes(String(spec.locale).toLowerCase())) {
  warn(`spec.locale "${spec.locale}" is non-standard (recommended: "en" or "es").`);
}
if (!spec.environments || typeof spec.environments !== "object" || Object.keys(spec.environments).length === 0) {
  err("At least one environment under spec.environments is required.");
} else {
  if (spec.defaultEnv && !spec.environments[spec.defaultEnv]) {
    err(`spec.defaultEnv "${spec.defaultEnv}" does not exist in spec.environments.`);
  }
  const activeDefaultEnv = spec.environments[spec.defaultEnv || Object.keys(spec.environments)[0]];
  if (spec.defaultNode && activeDefaultEnv && !(activeDefaultEnv.nodes || []).some((n) => n.id === spec.defaultNode)) {
    err(`spec.defaultNode "${spec.defaultNode}" not found in default environment "${spec.defaultEnv || Object.keys(spec.environments)[0]}".`);
  }
}

// 2. Environments, Referential Integrity & Geometry
const allNodeIds = new Set();

for (const [envKey, env] of Object.entries(spec.environments || {})) {
  const vb = (env.viewBox || "0 0 1200 600").split(/\s+/).map(Number);
  const [, , vbW, vbH] = vb.length === 4 ? vb : [0, 0, 1200, 600];
  const nodes = env.nodes || [];
  const edges = env.edges || [];
  const nodeMap = new Map();

  if (!env.name) err(`environments.${envKey}.name is missing.`);
  if (!Array.isArray(env.zones) || env.zones.length === 0) warn(`environments.${envKey}.zones is empty.`);
  if (nodes.length === 0) err(`environments.${envKey}.nodes is empty.`);

  for (const n of nodes) {
    if (!n.id || !n.label) err(`environments.${envKey}: node missing id or label.`);
    if (nodeMap.has(n.id)) err(`environments.${envKey}: duplicate node id "${n.id}".`);
    nodeMap.set(n.id, n);
    allNodeIds.add(n.id);
    if (!["ok", "warn", "critical"].includes(n.status)) err(`environments.${envKey}.node[${n.id}]: invalid status "${n.status}".`);
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y) || !Number.isFinite(n.w) || !Number.isFinite(n.h)) {
      err(`environments.${envKey}.node[${n.id}]: x, y, w, h must all be finite numbers.`);
    } else if (n.x < 0 || n.y < 0 || n.x + n.w > vbW || n.y + n.h > vbH) {
      warn(`environments.${envKey}.node[${n.id}]: exceeds viewBox ${vbW}x${vbH} (${n.x},${n.y},${n.w},${n.h}).`);
    }
    if ((n.label || "").length > 26) warn(`environments.${envKey}.node[${n.id}]: label "${n.label}" exceeds 26 chars.`);
    if ((n.sub || "").length > 34) warn(`environments.${envKey}.node[${n.id}]: sub "${n.sub}" exceeds 34 chars.`);
    if ((n.badge || "").length > 26) warn(`environments.${envKey}.node[${n.id}]: badge "${n.badge}" exceeds 26 chars.`);
    if (!n.role || !n.tech || !n.notes) warn(`environments.${envKey}.node[${n.id}]: missing role, tech, or notes.`);
    if (!Array.isArray(n.files) || n.files.length === 0) warn(`environments.${envKey}.node[${n.id}]: missing source file citations.`);
  }

  // Node-node overlap check
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      if (rectsOverlap(nodes[i], nodes[j], 4)) {
        err(`environments.${envKey}: nodes "${nodes[i].id}" and "${nodes[j].id}" overlap!`);
      }
    }
  }

  // Edges, label collisions, and segment-vs-node intersection checks
  const labelBoxes = [];
  for (const e of edges) {
    if (!nodeMap.has(e.from)) err(`environments.${envKey}: edge.from "${e.from}" not found in nodes.`);
    if (!nodeMap.has(e.to)) err(`environments.${envKey}: edge.to "${e.to}" not found in nodes.`);
    if (!e.label) warn(`environments.${envKey}: edge ${e.from}->${e.to} has no label.`);
    if ((e.label || "").length > 28) warn(`environments.${envKey}: edge label "${e.label}" exceeds 28 chars.`);

    if (typeof e.lx === "number" && typeof e.ly === "number" && e.label) {
      const pillW = Math.max(66, e.label.length * 6.8 + 18);
      const pillH = 22;
      const box = { x: e.lx - pillW / 2, y: e.ly - pillH / 2, w: pillW, h: pillH, id: `${e.from}->${e.to}("${e.label}")` };
      for (const n of nodes) {
        if (rectsOverlap(box, n, 1)) {
          warn(`environments.${envKey}: label ${box.id} overlaps node "${n.id}".`);
        }
      }
      for (const prev of labelBoxes) {
        if (rectsOverlap(box, prev, 2)) {
          warn(`environments.${envKey}: label ${box.id} collides with label ${prev.id}.`);
        }
      }
      labelBoxes.push(box);
    } else if (!e.pts) {
      warn(`environments.${envKey}: edge ${e.from}->${e.to} uses auto-routing (add explicit pts/lx/ly for crisp non-overlapping layout).`);
    } else if (e.label) {
      warn(`environments.${envKey}: edge ${e.from}->${e.to} defines pts and label "${e.label}" but omits explicit lx/ly coordinates.`);
    }

    // Check if explicit polyline segments pass through intermediate (non-endpoint) nodes
    if (Array.isArray(e.pts) && e.pts.length >= 2) {
      for (let k = 0; k < e.pts.length - 1; k++) {
        const [x1, y1] = e.pts[k];
        const [x2, y2] = e.pts[k + 1];
        for (const n of nodes) {
          if (n.id === e.from || n.id === e.to) continue;
          if (segmentIntersectsRect(x1, y1, x2, y2, n, 2)) {
            warn(`environments.${envKey}: edge ${e.from}->${e.to} segment #${k} crosses over node "${n.id}".`);
          }
        }
      }
    }
  }
}

// 3. CapacityModel & CostModel referential integrity
const cm = spec.capacityModel || spec.pgSimulatorDefaults;
if (cm && Array.isArray(cm.tiers) && cm.tiers.length > 0) {
  const tierIds = new Set(cm.tiers.map((t) => t.id));
  if (cm.current?.tier && !tierIds.has(cm.current.tier)) {
    err(`capacityModel.current.tier "${cm.current.tier}" not found in tiers (${[...tierIds].join(", ")}).`);
  }
  if (cm.recommended?.tier && !tierIds.has(cm.recommended.tier)) {
    err(`capacityModel.recommended.tier "${cm.recommended.tier}" not found in tiers (${[...tierIds].join(", ")}).`);
  }
  for (const sc of spec.costModel?.scenarios || []) {
    if (sc.tier && !tierIds.has(sc.tier)) {
      err(`costModel.scenarios[${sc.id}].tier "${sc.tier}" not found in capacity tiers (${[...tierIds].join(", ")}).`);
    }
  }
}

// 4. Findings & Severity Rubric
const findings = spec.findings || [];
if (findings.length === 0) warn("spec.findings is empty.");
for (const f of findings) {
  if (!f.id || !f.title || !f.file || !f.impact || !f.fix) err(`finding ${f.id || "?"} missing required field (id/title/file/impact/fix).`);
  if (!["critical", "high", "medium", "low"].includes(f.sev)) err(`finding ${f.id}: invalid severity "${f.sev}".`);
  for (const nid of f.nodeIds || []) {
    if (!allNodeIds.has(nid)) warn(`finding ${f.id}: nodeId "${nid}" not present in any environment.`);
  }
}

// 5. Checklist
if (!Array.isArray(spec.checklist) || spec.checklist.length === 0) warn("spec.checklist is empty.");

// 6. Scaling, Stateless Matrix & Capacity Tests
const sc = spec.scaling || {};
if (!Array.isArray(sc.statelessMatrix) || sc.statelessMatrix.length === 0) warn("scaling.statelessMatrix is empty.");
for (const r of sc.statelessMatrix || []) {
  const hasCanonical = ["stateless", "nearly-stateless", "stateful"].includes(String(r.statefulness || "").toLowerCase());
  const hasTextPrefix = /^(Stateless|Nearly Stateless|Mostly Stateless|Semi-Stateless|Casi Stateless|Stateful)/i.test(r.classification || "");
  if (!hasCanonical && !hasTextPrefix) {
    warn(`scaling.statelessMatrix[${r.component}]: set statefulness ("stateless"|"nearly-stateless"|"stateful") or prefix classification accordingly.`);
  }
}
if (!Array.isArray(sc.stages) || sc.stages.length < 3) warn("scaling.stages should define at least 3 progressive stages (e.g. E0 -> E2/E3).");
if (!Array.isArray(sc.capacityTests) || sc.capacityTests.length < 3) warn("scaling.capacityTests should define at least 3 concrete capacity tests.");

// 7. Multi-Cloud & Scale-to-Zero
const mc = spec.multicloud || {};
if (!mc.scaleToZeroVerdict?.headline) warn("multicloud.scaleToZeroVerdict.headline is missing.");
if (!Array.isArray(mc.providers) || mc.providers.length < 2) warn("multicloud.providers should compare at least 2 cloud/hosting options.");

// 8. IAM, ILB & Service Accounts
const iam = spec.iamAndNetwork || {};
if (typeof iam.ilbVerdict?.neededNow !== "boolean" || !iam.ilbVerdict?.summary) warn("iamAndNetwork.ilbVerdict (neededNow + summary) is missing.");
if (!Array.isArray(iam.serviceAccounts) || iam.serviceAccounts.length === 0) warn("iamAndNetwork.serviceAccounts is empty.");
for (const sa of iam.serviceAccounts || []) {
  if (!sa.mustNotHave) warn(`serviceAccount "${sa.name}" should explicitly document mustNotHave least-privilege boundaries.`);
}

// 9. Data Protection, GDPR, Reprocessing & Contracts (supports compliance.notApplicable)
const comp = spec.compliance || {};
if (!comp.notApplicable) {
  if (!Array.isArray(comp.gdprScorecard) || comp.gdprScorecard.length === 0) warn("compliance.gdprScorecard is empty (or set compliance.notApplicable with a reason).");
  if (!Array.isArray(comp.reprocessingRisks) || comp.reprocessingRisks.length === 0) warn("compliance.reprocessingRisks is empty (or set compliance.notApplicable).");
  if (!Array.isArray(comp.customerReadiness) || comp.customerReadiness.length === 0) warn("compliance.customerReadiness is empty (or set compliance.notApplicable).");
  if (!Array.isArray(comp.contractualChecklist) || comp.contractualChecklist.length === 0) warn("compliance.contractualChecklist is empty (or set compliance.notApplicable).");
}

// 10. Self-Hosted Playbook (supports selfHosted.notApplicable) & Decision Rationale
const sh = spec.selfHosted || {};
if (!sh.notApplicable) {
  if (!Array.isArray(sh.ingressOptions) || sh.ingressOptions.length === 0) warn("selfHosted.ingressOptions is empty (or set selfHosted.notApplicable for cloud-only projects).");
  if (!Array.isArray(sh.graduationTriggers) || sh.graduationTriggers.length === 0) warn("selfHosted.graduationTriggers is empty (or set selfHosted.notApplicable).");
}
if (!Array.isArray(spec.decisionRationale) || spec.decisionRationale.length === 0) warn("decisionRationale is empty (document why recommended topology choices were made & trade-offs).");

// 11. Markdown Sections
if (!Array.isArray(spec.markdownSections) || spec.markdownSections.length === 0) warn("markdownSections is empty.");

// 12. End-to-End Infra Studio Build, Standalone CSS, Engine Math & MCP Resource Check
const infraLensDir = findInfraLensDir();
if (infraLensDir) {
  try {
    const uiMod = await import(pathToFileURL(resolve(infraLensDir, "src/ui-template.mjs")).href);
    const engMod = await import(pathToFileURL(resolve(infraLensDir, "src/engine.mjs")).href);
    const mcpMod = await import(pathToFileURL(resolve(infraLensDir, "src/mcp-server.mjs")).href);

    // Verify engine math runs cleanly
    const capRes = engMod.simulateCapacity(spec);
    if (!Number.isFinite(capRes.totalPeak)) err("simulateCapacity returned non-numeric totalPeak.");
    const costRes = engMod.estimateCost(spec);
    if (!Number.isFinite(costRes.totalMonthlyUsd)) err("estimateCost returned non-numeric totalMonthlyUsd.");

    // Verify standalone HTML syntax, zero external CDN scripts, and embedded :root vars
    const html = uiMod.renderStudioHtml(spec);
    if (/<script[^>]+src=["']https?:\/\//i.test(html)) {
      err("Generated Studio HTML loads an external CDN <script> (must be 100% offline standalone).");
    }
    if (!html.includes(":root")) {
      err("Generated Studio HTML is missing :root CSS custom property definitions.");
    }
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    if (!match) err("Generated Studio HTML is missing <script> block.");
    else new Function(match[1]);

    const md = engMod.exportMarkdown(spec);
    if (!md || md.length < 100) err("exportMarkdown produced empty/short output.");
    if (md.includes("| undefined |")) err("exportMarkdown rendered literal 'undefined' in a Markdown table.");

    const resources = mcpMod.buildResources(spec);
    for (const r of resources) {
      const content = r.read();
      if (!content) err(`MCP resource ${r.uri} returned empty content.`);
    }
  } catch (e) {
    err(`Infra Studio / MCP integration check failed: ${e.message}`);
  }
} else {
  console.log("[INFO] infra-lens directory not found locally (set INFRA_LENS_DIR to also run HTML/MCP build checks).");
}

// Report
console.log(`Validated: ${specPath}`);
console.log(`Project:   ${spec.project?.name || "?"} (${Object.keys(spec.environments || {}).length} envs, ${findings.length} findings, ${(spec.checklist || []).length} checklist items, locale=${spec.locale || "en"})`);
console.log(`Errors:    ${errors.length}`);
console.log(`Warnings:  ${warnings.length}`);

if (errors.length) {
  console.log("\n--- ERRORS ---");
  for (const e of errors) console.log(`  [ERROR] ${e}`);
}
if (warnings.length) {
  console.log("\n--- WARNINGS ---");
  for (const w of warnings) console.log(`  [WARN]  ${w}`);
}

if (errors.length > 0 || (strict && warnings.length > 0)) {
  process.exit(1);
}
console.log("\nValidation PASSED.");
