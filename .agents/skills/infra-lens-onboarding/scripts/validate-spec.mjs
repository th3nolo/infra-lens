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
import { resolve, dirname, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function findInfraLensDir() {
  const candidates = [
    process.env.INFRA_LENS_DIR,
    resolve(__dirname, "../../../../infra-lens"),
  ].filter(Boolean);
  return candidates.find((dir) => existsSync(resolve(dir, "src/ui-template.mjs"))) || null;
}

const specArg = process.argv[2];
if (!specArg) {
  console.error("Usage: node validate-spec.mjs <spec.json> [--strict] [--verify-source] [--source [repo=]root] [--inventory [repo=]trusted.json] [--revision [repo=]sha]");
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

// A repository scan can establish file coverage, but cannot supply a
// complete infrastructure audit. Validate its inventory and evidence instead
// of requiring missing audit sections. Explicit sections still get all checks.
const coverage = spec.project?.coverage;
const isScan = coverage !== undefined;
const analyzed = new Set();
const hasCitation = (file) => typeof file === "string" && analyzed.has(file.replace(/:[1-9]\d*$/, ""));
const hasLine = (file) => hasCitation(file) && /:[1-9]\d*$/.test(file);
if (isScan) {
  if (!Number.isInteger(coverage?.total) || !Array.isArray(coverage?.analyzed) ||
      !Array.isArray(coverage?.skipped) || !Array.isArray(coverage?.capsApplied)) {
    err("Invalid project.coverage shape.");
  } else {
    const paths = new Set();
    for (const path of coverage.analyzed) {
      if (typeof path !== "string" || !path) err("Invalid analyzed path.");
      paths.add(path);
      analyzed.add(path);
    }
    for (const entry of coverage.skipped) {
      if (typeof entry?.path !== "string" || !entry.path || typeof entry.reason !== "string" || !entry.reason.trim()) {
        err("Each skipped path needs a reason.");
      }
      paths.add(entry?.path);
    }
    if (paths.size !== coverage.total || coverage.analyzed.length + coverage.skipped.length !== coverage.total) {
      err("Coverage paths must be distinct and reconcile with the total.");
    }
  }
  for (const key of ["deployManifest", "iac", "datastore", "httpServer", "ci"]) {
    const files = spec.evidence?.files?.[key];
    if (!Array.isArray(files) || spec.evidence?.[key] !== (files.length > 0)) {
      err(`Missing or inconsistent scan evidence for ${key}.`);
    } else if (files.some((path) => !hasCitation(path))) {
      err(`Scan evidence for ${key} cites an unanalyzed file.`);
    }
  }
  for (const ref of spec.evidence?.unresolvedBuildReferences || []) {
    if (!hasLine(ref.file)) err("Unresolved build reference lacks a valid source citation.");
  }
}

// 2. Environments, Child Views (v2.1), Referential Integrity & Geometry
const allNodeIds = new Set();
const viewNodeMaps = new Map();
const childViewGraph = new Map(); // sourceViewKey -> Set<childViewId>

function validateGraphView(scopeLabel, viewKey, viewObj, { isChildView = false } = {}) {
  const vb = (viewObj.viewBox || "0 0 1200 600").split(/\s+/).map(Number);
  const [, , vbW, vbH] = vb.length === 4 ? vb : [0, 0, 1200, 600];
  const nodes = viewObj.nodes || [];
  const edges = viewObj.edges || [];
  const nodeMap = new Map();

  if (isChildView) {
    if (!viewObj.title && !viewObj.name) err(`${scopeLabel}.title is missing.`);
    if (viewObj.parentEnv && !spec.environments?.[viewObj.parentEnv]) {
      err(`${scopeLabel}.parentEnv "${viewObj.parentEnv}" does not exist in spec.environments.`);
    }
  } else if (!viewObj.name) {
    err(`${scopeLabel}.name is missing.`);
  }
  if (!Array.isArray(viewObj.zones) || viewObj.zones.length === 0) warn(`${scopeLabel}.zones is empty.`);
  if (nodes.length === 0 && !(isScan && !isChildView && spec.project.kind === "unknown" && !spec.defaultNode)) {
    err(`${scopeLabel}.nodes is empty.`);
  }

  const childTargets = new Set();
  childViewGraph.set(viewKey, childTargets);

  for (const n of nodes) {
    if (!n.id || !n.label) err(`${scopeLabel}: node missing id or label.`);
    if (nodeMap.has(n.id)) err(`${scopeLabel}: duplicate node id "${n.id}".`);
    nodeMap.set(n.id, n);
    allNodeIds.add(n.id);
    if (!["ok", "warn", "critical"].includes(n.status)) err(`${scopeLabel}.node[${n.id}]: invalid status "${n.status}".`);
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y) || !Number.isFinite(n.w) || !Number.isFinite(n.h)) {
      err(`${scopeLabel}.node[${n.id}]: x, y, w, h must all be finite numbers.`);
    } else if (n.x < 0 || n.y < 0 || n.x + n.w > vbW || n.y + n.h > vbH) {
      warn(`${scopeLabel}.node[${n.id}]: exceeds viewBox ${vbW}x${vbH} (${n.x},${n.y},${n.w},${n.h}).`);
    }
    if ((n.label || "").length > 26) warn(`${scopeLabel}.node[${n.id}]: label "${n.label}" exceeds 26 chars.`);
    if ((n.sub || "").length > 34) warn(`${scopeLabel}.node[${n.id}]: sub "${n.sub}" exceeds 34 chars.`);
    if ((n.badge || "").length > 26) warn(`${scopeLabel}.node[${n.id}]: badge "${n.badge}" exceeds 26 chars.`);
    if (!n.role || !n.tech || !n.notes) warn(`${scopeLabel}.node[${n.id}]: missing role, tech, or notes.`);
    if (!Array.isArray(n.files) || n.files.length === 0) warn(`${scopeLabel}.node[${n.id}]: missing source file citations.`);
    if (isScan && Array.isArray(n.files) && n.files.some((path) => !hasCitation(path))) {
      err(`${scopeLabel}.node[${n.id}] cites an unanalyzed file.`);
    }
    if (isScan && n.declarations?.some((d) => !hasLine(d.file))) {
      err(`${scopeLabel}.node[${n.id}] has an invalid build declaration citation.`);
    }

    if (n.childViewId !== undefined && n.childViewId !== null && n.childViewId !== "") {
      if (!spec.views || typeof spec.views !== "object" || !spec.views[n.childViewId]) {
        err(`${scopeLabel}.node[${n.id}]: childViewId "${n.childViewId}" does not exist in spec.views.`);
      } else {
        childTargets.add(n.childViewId);
      }
    }
  }

  viewNodeMaps.set(viewKey, nodeMap);

  // Node-node overlap check
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      if (rectsOverlap(nodes[i], nodes[j], 4)) {
        err(`${scopeLabel}: nodes "${nodes[i].id}" and "${nodes[j].id}" overlap!`);
      }
    }
  }

  // Edges, label collisions, and Liang-Barsky segment-vs-node intersection checks
  const labelBoxes = [];
  for (const e of edges) {
    if (isScan && e.flows?.includes("build") && (!hasLine(e.file) || (e.source && !analyzed.has(e.source)) ||
        (e.definitions && (!Array.isArray(e.definitions) || !e.definitions.length || !e.definitions.every(hasLine))))) {
      err(`${scopeLabel}: invalid build edge evidence for ${e.from}->${e.to}.`);
    }
    if (!nodeMap.has(e.from)) err(`${scopeLabel}: edge.from "${e.from}" not found in nodes.`);
    if (!nodeMap.has(e.to)) err(`${scopeLabel}: edge.to "${e.to}" not found in nodes.`);
    if (!e.label) warn(`${scopeLabel}: edge ${e.from}->${e.to} has no label.`);
    if ((e.label || "").length > 28) warn(`${scopeLabel}: edge label "${e.label}" exceeds 28 chars.`);

    if (typeof e.lx === "number" && typeof e.ly === "number" && e.label) {
      const pillW = Math.max(66, e.label.length * 6.8 + 18);
      const pillH = 22;
      const box = { x: e.lx - pillW / 2, y: e.ly - pillH / 2, w: pillW, h: pillH, id: `${e.from}->${e.to}("${e.label}")` };
      for (const n of nodes) {
        if (rectsOverlap(box, n, 1)) {
          warn(`${scopeLabel}: label ${box.id} overlaps node "${n.id}".`);
        }
      }
      for (const prev of labelBoxes) {
        if (rectsOverlap(box, prev, 2)) {
          warn(`${scopeLabel}: label ${box.id} collides with label ${prev.id}.`);
        }
      }
      labelBoxes.push(box);
    } else if (!e.pts) {
      warn(`${scopeLabel}: edge ${e.from}->${e.to} uses auto-routing (add explicit pts/lx/ly for crisp non-overlapping layout).`);
    } else if (e.label) {
      warn(`${scopeLabel}: edge ${e.from}->${e.to} defines pts and label "${e.label}" but omits explicit lx/ly coordinates.`);
    }

    // Check if explicit polyline segments pass through intermediate (non-endpoint) nodes
    if (Array.isArray(e.pts) && e.pts.length >= 2) {
      for (let k = 0; k < e.pts.length - 1; k++) {
        const [x1, y1] = e.pts[k];
        const [x2, y2] = e.pts[k + 1];
        for (const n of nodes) {
          if (n.id === e.from || n.id === e.to) continue;
          if (segmentIntersectsRect(x1, y1, x2, y2, n, 2)) {
            warn(`${scopeLabel}: edge ${e.from}->${e.to} segment #${k} crosses over node "${n.id}".`);
          }
        }
      }
    }
  }
}

for (const [envKey, env] of Object.entries(spec.environments || {})) {
  validateGraphView(`environments.${envKey}`, envKey, env, { isChildView: false });
}

// 2b. Recursive validation of optional spec.views (C4 Level 3/4+)
if (spec.views !== undefined) {
  if (!spec.views || typeof spec.views !== "object" || Array.isArray(spec.views)) {
    err("spec.views must be a plain object keyed by viewId.");
  } else {
    for (const [viewId, viewObj] of Object.entries(spec.views)) {
      if (spec.environments?.[viewId]) {
        err(`views.${viewId}: viewId collides with an environment key of the same name.`);
      }
      validateGraphView(`views.${viewId}`, viewId, viewObj, { isChildView: true });
      if (viewObj.parentEnv && viewObj.parentNodeId && viewNodeMaps.has(viewObj.parentEnv)) {
        const parentEnvMap = viewNodeMaps.get(viewObj.parentEnv);
        if (!parentEnvMap.has(viewObj.parentNodeId)) {
          warn(`views.${viewId}: parentNodeId "${viewObj.parentNodeId}" not found directly in environments.${viewObj.parentEnv}.`);
        }
      }
    }
  }
}

// 2c. Cycle detection across childViewId hierarchy (DFS 3-color)
{
  const color = new Map(); // 0=unvisited, 1=visiting, 2=done
  const stack = [];
  const reportedCycles = new Set();

  const dfs = (u) => {
    color.set(u, 1);
    stack.push(u);
    for (const v of childViewGraph.get(u) || []) {
      const state = color.get(v) || 0;
      if (state === 1) {
        const idx = stack.indexOf(v);
        const cyclePath = [...stack.slice(idx), v].join(" -> ");
        if (!reportedCycles.has(cyclePath)) {
          reportedCycles.add(cyclePath);
          err(`Cycle detected in childViewId hierarchy: ${cyclePath}`);
        }
      } else if (state === 0) {
        dfs(v);
      }
    }
    stack.pop();
    color.set(u, 2);
  };

  for (const key of childViewGraph.keys()) {
    if ((color.get(key) || 0) === 0) dfs(key);
  }
}

// 2d. Optional spec.flowSteps validation (viewId, from, to targets)
if (spec.flowSteps !== undefined) {
  if (!spec.flowSteps || typeof spec.flowSteps !== "object" || Array.isArray(spec.flowSteps)) {
    err("spec.flowSteps must be a plain object keyed by flowKey.");
  } else {
    for (const [flowKey, flowObj] of Object.entries(spec.flowSteps)) {
      if (!flowObj || typeof flowObj !== "object") {
        err(`flowSteps.${flowKey} must be an object.`);
        continue;
      }
      if (!flowObj.title) warn(`flowSteps.${flowKey}.title is missing.`);
      if (!Array.isArray(flowObj.steps) || flowObj.steps.length === 0) {
        err(`flowSteps.${flowKey}.steps must be a non-empty array.`);
        continue;
      }
      for (let i = 0; i < flowObj.steps.length; i++) {
        const s = flowObj.steps[i];
        const tag = `flowSteps.${flowKey}.steps[${i}]`;
        if (!Number.isFinite(Number(s?.step))) err(`${tag}: step must be a finite number.`);
        if (!s?.viewId || !viewNodeMaps.has(s.viewId)) {
          err(`${tag}: viewId "${s?.viewId || ""}" not found in spec.environments or spec.views.`);
          continue;
        }
        const targetMap = viewNodeMaps.get(s.viewId);
        if (!s.from || !targetMap.has(s.from)) {
          err(`${tag}: from node "${s.from || ""}" not found in view "${s.viewId}".`);
        }
        if (!s.to || !targetMap.has(s.to)) {
          err(`${tag}: to node "${s.to || ""}" not found in view "${s.viewId}".`);
        }
        if (!s.label) warn(`${tag}: missing step label.`);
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

// Scans keep ungrouped package evidence even when the diagram groups a
// large module. Check each citation against the owning product directory.
const goPackages = new Map();
if (isScan) {
  const go = spec.evidence?.go;
  const isSite = (site, dir) => analyzed.has(site?.file) && site.file.endsWith(".go") &&
    posix.dirname(site.file) === dir && Number.isInteger(site.line) && site.line > 0;
  for (const pkg of spec.project?.repos || []) {
    if (!pkg.go) continue;
    const { location, go: info } = pkg;
    if (goPackages.has(location) || !info.name || !isSite(info.evidence, location) ||
        !["command", "handler", "storage", "library"].includes(info.role)) {
      err(`Invalid Go package or role citation at ${location}.`);
    }
    goPackages.set(location, info);
  }
  if (go || goPackages.size) {
    const env = spec.environments?.[spec.defaultEnv];
    if (go?.packageCount !== goPackages.size || go?.visible !== env?.nodes?.filter(n => n.go).length) {
      err("Go package counts do not match the inventory and diagram.");
    }
    const pairs = new Set();
    if (!Array.isArray(go?.imports) || go.importCount !== go.imports.length) {
      err("Missing or inconsistent Go import inventory.");
    } else for (const edge of go.imports) {
      const key = edge?.fromDir + "\0" + edge?.toDir;
      const first = edge?.sites?.[0];
      if (edge?.kind !== "go-import" || !goPackages.has(edge.fromDir) || !edge.target ||
          edge.fromDir === edge.toDir || pairs.has(key) || goPackages.get(edge.toDir)?.importPath !== edge.target ||
          !Array.isArray(edge.sites) || !first || edge.file !== `${first.file}:${first.line}` ||
          edge.sites.some(s => !isSite(s, edge.fromDir))) err(`Invalid Go import or citation at ${edge?.file}.`);
      pairs.add(key);
    }
  }
}

// 4. Findings & Severity Rubric
const findings = spec.findings || [];
if (isScan && spec.vendored) {
  const { enabled, trees, findings: upstream } = spec.vendored;
  if (typeof enabled !== "boolean" || !Array.isArray(trees) || !Array.isArray(upstream) ||
      (!enabled && upstream.length) || enabled !== spec.scanMeta?.config?.includeVendored) {
    err("Invalid vendored inventory or opt-in state.");
  } else {
    const files = new Map(), ids = new Set(findings.map(f => f.id));
    const listed = new Set([...analyzed, ...(coverage?.skipped || []).map(item => item.path)]);
    for (const tree of trees) {
      if (!tree?.path || !Array.isArray(tree.nativeFiles) ||
          (tree.owner != null && !goPackages.get(tree.owner)?.vendored?.includes(tree.path))) {
        err("Invalid vendored tree or package owner.");
        continue;
      }
      for (const path of tree.nativeFiles) {
        if (!listed.has(path) || !path.startsWith(tree.path + "/") || files.has(path)) {
          err(`Invalid or duplicate vendored path ${path}.`);
        }
        files.set(path, tree.path);
      }
    }
    if (findings.some(f => f.vendored || files.has(f.evidence?.file))) err("Vendored finding in the product list.");
    for (const f of upstream) {
      const ev = f.evidence;
      if (!f.vendored || !/^V[1-9]\d*$/.test(f.id) || ids.has(f.id) || f.excerpt != null ||
          !f.tree || files.get(ev?.file) !== f.tree || ev?.kind !== "present" ||
          !Number.isInteger(ev.line) || ev.line < 1 || f.file !== `${ev.file}:${ev.line}` || !hasLine(f.file)) {
        err(`Invalid vendored finding ${f.id}.`);
      }
      ids.add(f.id);
    }
  }
}
const repoKind = String(spec.project?.kind || "").toLowerCase();
const infraLensDir = findInfraLensDir();
let sourceResult;
const sourceErrors = [];
try {
  if (!infraLensDir) throw new Error("Cannot find bundled source verification module");
  const verifier = await import(pathToFileURL(resolve(infraLensDir, "src/evidence-integrity.mjs")).href);
  const structural = verifier.validateEvidence(spec);
  structural.errors.forEach(err);
  sourceResult = structural;
  try {
    const options = verifier.sourceOptions(process.argv.slice(3), specPath);
    if (options.requireSource) {
      sourceResult = verifier.validateEvidence(spec, options);
      sourceErrors.push(...sourceResult.errors.filter(message => !structural.errors.includes(message)));
    }
  } catch (e) {
    sourceResult = { status: "invalid" };
    sourceErrors.push("Source verification failed: " + e.message);
  }
  if (spec.assessmentPlan) {
    const { validatePlan } = await import(pathToFileURL(resolve(infraLensDir, "src/assessment.mjs")).href);
    validatePlan(spec, spec.assessmentPlan);
  }
} catch (e) {
  err("Evidence verification failed: " + e.message);
}
const nonServiceKind = ["cli", "library", "mcp-server", "os-kernel", "unknown"].includes(repoKind);
if (findings.length === 0 && !nonServiceKind && !isScan) warn("spec.findings is empty.");
for (const f of findings) {
  const ev = f.evidence;
  const projectOnly = isScan && ev?.kind === "absent" && ev.attribution === "project" &&
    ev.file === null && f.file === null && !ev.trigger && ev.line == null && ev.column == null;
  if (!f.id || !f.title || (!projectOnly && !f.file) || !f.impact || !f.fix) err(`finding ${f.id || "?"} missing required field (id/title/file/impact/fix).`);
  if (f.file === ".") err(`finding ${f.id || "?"}: file must not be "." — cite a real file/line or manifest scope.`);
  if (!["critical", "high", "medium", "low"].includes(f.sev)) err(`finding ${f.id}: invalid severity "${f.sev}".`);
  if (isScan && !projectOnly && (!analyzed.has(f.evidence?.file) || !hasCitation(f.file)
      || (f.evidence.kind === "present" && f.file !== `${f.evidence.file}:${f.evidence.line}`))) {
    err(`finding ${f.id}: citation must match evidence in an analyzed file.`);
  }
  if (isScan && ev?.attribution === "project" && !projectOnly) err(`finding ${f.id}: invalid project scope.`);
  if (isScan && (ev?.trigger || ev?.attribution === "service")) {
    const t = ev.trigger;
    if (ev.kind !== "absent" || ev.attribution !== "service" || ev.line != null || ev.column != null ||
        t?.kind !== "service" || t.file !== ev.file || !Number.isInteger(t.line) || t.line < 1 ||
        /(?:^|\/)(?:setup\.py|package\.json|Cargo\.toml|go\.mod|go\.sum|Gemfile|[^/]+\.lock)$/i.test(t.file) ||
        f.file !== `${t.file}:${t.line}` || !hasLine(f.file)) err(`finding ${f.id}: invalid service trigger.`);
  }
  if (isScan && ev?.guard) {
    const g = ev.guard;
    if (ev.kind !== "present" || g.file !== ev.file || g.status !== "unverified" ||
        !Number.isInteger(g.line) || g.line < 1 || !Number.isInteger(g.column) || g.column < 1 ||
        !(g.line < ev.line || (g.line === ev.line && g.column < ev.column))) err(`finding ${f.id}: invalid guard location.`);
  }
  if (f.evidence !== undefined) {
    if (!ev || typeof ev !== "object" || !["present", "absent"].includes(ev.kind) || (!projectOnly && !ev.file) || ev.file === "." || !ev.detail) {
      err(`finding ${f.id}: invalid evidence object (requires kind 'present'|'absent', non-dot file, detail).`);
    } else if (ev.kind === "present" && (!Number.isInteger(ev.line) || ev.line < 1)) {
      err(`finding ${f.id}: present evidence must include a positive integer line number.`);
    } else if (ev.kind === "absent" && (!ev.scope || !Array.isArray(ev.scope.globs) || typeof ev.scope.fileCount !== "number" || !ev.scope.pattern)) {
      err(`finding ${f.id}: absent evidence must include scope { globs, fileCount, pattern }.`);
    }
  }
  for (const nid of f.nodeIds || []) {
    if (!allNodeIds.has(nid)) warn(`finding ${f.id}: nodeId "${nid}" not present in any environment.`);
  }
}

// 5. Checklist
if ((!Array.isArray(spec.checklist) || spec.checklist.length === 0) && !nonServiceKind && (!isScan || findings.length)) warn("spec.checklist is empty.");

// 6. Scaling, Stateless Matrix & Capacity Tests
if (!isScan || spec.scaling != null) {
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
}

// 7. Multi-Cloud & Scale-to-Zero
if (!isScan || spec.multicloud != null) {
  const mc = spec.multicloud || {};
  if (!mc.scaleToZeroVerdict?.headline) warn("multicloud.scaleToZeroVerdict.headline is missing.");
  if (!Array.isArray(mc.providers) || mc.providers.length < 2) warn("multicloud.providers should compare at least 2 cloud/hosting options.");
}

// 8. IAM, ILB & Service Accounts
if (!isScan || spec.iamAndNetwork != null) {
  const iam = spec.iamAndNetwork || {};
  if (typeof iam.ilbVerdict?.neededNow !== "boolean" || !iam.ilbVerdict?.summary) warn("iamAndNetwork.ilbVerdict (neededNow + summary) is missing.");
  if (!Array.isArray(iam.serviceAccounts) || iam.serviceAccounts.length === 0) warn("iamAndNetwork.serviceAccounts is empty.");
  for (const sa of iam.serviceAccounts || []) {
    if (!sa.mustNotHave) warn(`serviceAccount "${sa.name}" should explicitly document mustNotHave least-privilege boundaries.`);
  }
}

// 9. Data Protection, GDPR, Reprocessing & Contracts (supports compliance.notApplicable)
if (!isScan || spec.compliance != null) {
  const comp = spec.compliance || {};
  if (!comp.notApplicable) {
    if (!Array.isArray(comp.gdprScorecard) || comp.gdprScorecard.length === 0) warn("compliance.gdprScorecard is empty (or set compliance.notApplicable with a reason).");
    if (!Array.isArray(comp.reprocessingRisks) || comp.reprocessingRisks.length === 0) warn("compliance.reprocessingRisks is empty (or set compliance.notApplicable).");
    if (!Array.isArray(comp.customerReadiness) || comp.customerReadiness.length === 0) warn("compliance.customerReadiness is empty (or set compliance.notApplicable).");
    if (!Array.isArray(comp.contractualChecklist) || comp.contractualChecklist.length === 0) warn("compliance.contractualChecklist is empty (or set compliance.notApplicable).");
  }
}

// 10. Self-Hosted Playbook (supports selfHosted.notApplicable) & Decision Rationale
if (!isScan || spec.selfHosted != null) {
  const sh = spec.selfHosted || {};
  if (!sh.notApplicable) {
    if (!Array.isArray(sh.ingressOptions) || sh.ingressOptions.length === 0) warn("selfHosted.ingressOptions is empty (or set selfHosted.notApplicable for cloud-only projects).");
    if (!Array.isArray(sh.graduationTriggers) || sh.graduationTriggers.length === 0) warn("selfHosted.graduationTriggers is empty (or set selfHosted.notApplicable).");
  }
}
if (!Array.isArray(spec.decisionRationale) || spec.decisionRationale.length === 0) warn("decisionRationale is empty (document why recommended topology choices were made & trade-offs).");

// 11. Markdown Sections
if (!Array.isArray(spec.markdownSections) || spec.markdownSections.length === 0) warn("markdownSections is empty.");

// 12. End-to-End Infra Studio Build, Standalone CSS, Engine Math & MCP Resource Check
if (infraLensDir) {
  try {
    const uiMod = await import(pathToFileURL(resolve(infraLensDir, "src/ui-template.mjs")).href);
    const engMod = await import(pathToFileURL(resolve(infraLensDir, "src/engine.mjs")).href);
    const mcpMod = await import(pathToFileURL(resolve(infraLensDir, "src/mcp-server.mjs")).href);

    // Verify engine math runs cleanly
    const capRes = engMod.simulateCapacity(spec);
    if (isScan && !cm) {
      if (capRes.status !== "NOT_ASSESSED" || capRes.totalPeak != null) err("Scan invents capacity without a model.");
    } else if (!Number.isFinite(capRes.totalPeak)) err("simulateCapacity returned non-numeric totalPeak.");
    const costRes = engMod.estimateCost(spec);
    if (isScan && !spec.costModel) {
      if (costRes.status !== "NOT_ASSESSED" || costRes.totalMonthlyUsd != null) err("Scan invents costs without a model.");
    } else if (!Number.isFinite(costRes.totalMonthlyUsd)) err("estimateCost returned non-numeric totalMonthlyUsd.");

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

    // Exercise v2.1 hierarchical view, flow walkthrough, and view diff helpers
    if (typeof engMod.listDrillableNodes === "function") {
      engMod.listDrillableNodes(spec);
    }
    for (const viewId of Object.keys(spec.views || {})) {
      const internals = engMod.getNodeInternals(spec, null, null, viewId);
      if (!internals.found) err(`getNodeInternals failed to resolve view "${viewId}".`);
    }
    for (const flowKey of Object.keys(spec.flowSteps || {})) {
      const wt = engMod.getFlowWalkthrough(spec, flowKey);
      if (!wt.found || wt.steps.length === 0) err(`getFlowWalkthrough failed for flow "${flowKey}".`);
    }
  } catch (e) {
    err(`Infra Studio / MCP integration check failed: ${e.message}`);
  }
} else {
  console.log("[INFO] infra-lens directory not found locally (set INFRA_LENS_DIR to also run HTML/MCP build checks).");
}

// Report
const viewCount = Object.keys(spec.views || {}).length;
const flowCount = Object.keys(spec.flowSteps || {}).length;
console.log(`Validated: ${specPath}`);
console.log(`Project:   ${spec.project?.name || "?"} (${Object.keys(spec.environments || {}).length} envs, ${viewCount} views, ${flowCount} flows, ${findings.length} findings, ${(spec.checklist || []).length} checklist items, locale=${spec.locale || "en"})`);
console.log("Structure: " + (errors.length || (strict && warnings.length) ? "invalid" : "valid"));
errors.push(...sourceErrors);
console.log("Evidence:  " + (sourceResult?.status || "invalid") + " (" + (sourceResult?.verified || 0) + " checked, " + (sourceResult?.supporting || 0) + " supporting locations, " + (sourceResult?.unverified || 0) + " without independent proof)");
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
