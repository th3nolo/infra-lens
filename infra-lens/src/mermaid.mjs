import { getView } from "./core.mjs";

/**
 * Mermaid exporter (zero dependencies).
 *
 * Renders any L2 environment or C4 L3 child view of an infra-spec as a Mermaid
 * `flowchart`, so an agent or model can read the topology as text instead of
 * inferring it from the generated Studio HTML.
 *
 * - Zones become subgraphs, assigned by node geometry (deepest zone wins).
 * - Node status becomes a classDef; external boundary nodes get a dashed class.
 * - Dashed spec edges stay dashed; edge labels are preserved.
 * - Mermaid ids are sanitized, labels are escaped, and every emitted diagram is
 *   a plain `flowchart` that GitHub, the Mermaid CLI, and `mermaid.parse` accept.
 */

const DIRECTIONS = new Set(["LR", "RL", "TD", "TB", "BT"]);

const STATUS_CLASS = {
  ok: "statusOk",
  warn: "statusWarn",
  critical: "statusCritical",
};

const CLASS_DEFS = {
  statusOk: "stroke:#2f855a,stroke-width:1px",
  statusWarn: "stroke:#b7791f,stroke-width:2px",
  statusCritical: "stroke:#c53030,stroke-width:2px",
  externalNode: "stroke-dasharray:4 3,stroke:#6b46c1,stroke-width:1.5px",
};

function normalizeDirection(value) {
  const dir = String(value || "LR").toUpperCase();
  return DIRECTIONS.has(dir) ? dir : "LR";
}

function escapeLabel(text) {
  return String(text ?? "")
    .replace(/#/g, "#35;")
    .replace(/"/g, "#quot;")
    .replace(/\r?\n/g, "<br/>")
    .trim();
}

function sanitizeId(raw, used, prefix) {
  const cleaned = `${prefix}${String(raw ?? "node").replace(/[^A-Za-z0-9_]/g, "_")}`;
  let id = /^[0-9]/.test(cleaned) ? `n_${cleaned}` : cleaned;
  while (used.has(id)) id = `${id}_`;
  used.add(id);
  return id;
}

function nodeLabel(node) {
  const main = escapeLabel(node.label || node.id);
  const sub = escapeLabel(node.sub || node.tech || "");
  return sub ? `${main}<br/>${sub}` : main;
}

function statusClass(node) {
  return STATUS_CLASS[String(node.status || "ok").toLowerCase()] || null;
}

/** Maps each node id to the deepest zone whose rectangle contains the node's center. */
function zoneOwner(nodes, zones) {
  const owner = new Map();
  if (!Array.isArray(zones) || zones.length === 0) return owner;
  for (const node of nodes) {
    if (typeof node.x !== "number" || typeof node.y !== "number") continue;
    const cx = node.x + (node.w || 0) / 2;
    const cy = node.y + (node.h || 0) / 2;
    let best = -1;
    let bestArea = Number.POSITIVE_INFINITY;
    zones.forEach((zone, index) => {
      if (typeof zone.x !== "number" || typeof zone.y !== "number") return;
      const inside = cx >= zone.x && cx <= zone.x + (zone.w || 0) && cy >= zone.y && cy <= zone.y + (zone.h || 0);
      if (!inside) return;
      const area = (zone.w || 0) * (zone.h || 0);
      if (area < bestArea) {
        best = index;
        bestArea = area;
      }
    });
    if (best !== -1) owner.set(node.id, best);
  }
  return owner;
}

/**
 * Renders one view body (nodes, zone subgraphs, edges, class assignments).
 * Returns diagram lines only; `flowchart <dir>` is emitted by the caller.
 */
function renderViewBody(view, { indent = 1, prefix = "", used, classes }) {
  const pad = "  ".repeat(indent);
  const nodes = view?.nodes || [];
  const edges = view?.edges || [];
  const zones = view?.zones || [];
  const ids = new Map();
  const lines = [];

  for (const node of nodes) ids.set(node.id, sanitizeId(node.id, used, prefix));

  const owner = zoneOwner(nodes, zones);
  const zoned = new Map();
  const loose = [];
  for (const node of nodes) {
    const zoneIndex = owner.get(node.id);
    if (zoneIndex === undefined) {
      loose.push(node);
      continue;
    }
    if (!zoned.has(zoneIndex)) zoned.set(zoneIndex, []);
    zoned.get(zoneIndex).push(node);
  }

  for (const [zoneIndex, zoneNodes] of [...zoned.entries()].sort((a, b) => a[0] - b[0])) {
    const zone = zones[zoneIndex];
    const zoneId = sanitizeId(`zone_${zoneIndex}_${zone.label || "zone"}`, used, prefix);
    lines.push(`${pad}subgraph ${zoneId}["${escapeLabel(zone.label || `Zone ${zoneIndex + 1}`)}"]`);
    for (const node of zoneNodes) lines.push(`${pad}  ${ids.get(node.id)}["${nodeLabel(node)}"]`);
    lines.push(`${pad}end`);
  }

  for (const node of loose) lines.push(`${pad}${ids.get(node.id)}["${nodeLabel(node)}"]`);

  for (const edge of edges) {
    const from = ids.get(edge.from);
    const to = ids.get(edge.to);
    if (!from || !to) continue;
    const label = edge.label ? escapeLabel(edge.label) : "";
    if (edge.dashed) {
      lines.push(label ? `${pad}${from} -. "${label}" .-> ${to}` : `${pad}${from} -.-> ${to}`);
    } else {
      lines.push(label ? `${pad}${from} -->|"${label}"| ${to}` : `${pad}${from} --> ${to}`);
    }
  }

  for (const node of nodes) {
    const cls = statusClass(node);
    if (cls) {
      classes.add(cls);
      lines.push(`${pad}class ${ids.get(node.id)} ${cls};`);
    }
    if (node.external) {
      classes.add("externalNode");
      lines.push(`${pad}class ${ids.get(node.id)} externalNode;`);
    }
  }

  return lines;
}

function summarize(view) {
  const nodes = view?.nodes || [];
  const edges = view?.edges || [];
  const zones = view?.zones || [];
  const external = nodes.filter((n) => n.external).length;
  const parts = [`${nodes.length} nodes`, `${edges.length} edges`];
  if (zones.length) parts.push(`${zones.length} zones`);
  if (external) parts.push(`${external} external`);
  return parts.join(" · ");
}

/**
 * Renders an infra-spec (or one of its views) as a Mermaid `flowchart` string.
 *
 * @param {object} spec           Parsed infra-spec JSON.
 * @param {object} [options]
 * @param {string} [options.env]        Environment key (defaults to spec.defaultEnv).
 * @param {string} [options.view]       C4 child view id (wins over env).
 * @param {boolean} [options.all]       Emit every environment as its own subgraph.
 * @param {string} [options.direction]  LR | RL | TD | TB | BT (default LR).
 * @returns {string} Mermaid document.
 */
export function exportMermaid(spec, { env, view, all = false, direction } = {}) {
  if (!spec || typeof spec !== "object") throw new Error("No infra-spec loaded; pass --spec <path/to/spec.json>.");

  const dir = normalizeDirection(direction);
  const project = spec.project || {};
  const header = [`%% infra-lens mermaid export · ${project.name || "Project"}${project.org ? ` (${project.org})` : ""}`];
  const used = new Set();
  const classes = new Set();
  const lines = [...header];

  if (all) {
    const envKeys = Object.keys(spec.environments || {});
    if (envKeys.length === 0) throw new Error("No environments found in the spec; nothing to export.");
    lines.push(`%% environments: ${envKeys.join(", ")}`);
    lines.push(`flowchart ${dir}`);
    for (const key of envKeys) {
      const target = getView(spec, key);
      if (!target) continue;
      lines.push(`  %% ${key} · ${summarize(target)}`);
      lines.push(`  subgraph ${sanitizeId(`env_${key}`, used, "")}["${escapeLabel(target.title || target.name || key)}"]`);
      lines.push(...renderViewBody(target, { indent: 2, prefix: `${key}_`, used, classes }));
      lines.push("  end");
    }
  } else {
    const key = view || env || spec.defaultEnv || Object.keys(spec.environments || {})[0];
    const target = getView(spec, key);
    if (!target) {
      const known = [...Object.keys(spec.environments || {}), ...Object.keys(spec.views || {})];
      throw new Error(`Unknown environment or view "${key}". Known keys: ${known.join(", ") || "(none)"}.`);
    }
    lines.push(`%% target: ${key} (${target.level || "L2"} · ${target.title || target.name || key}) · ${summarize(target)}`);
    lines.push(`flowchart ${dir}`);
    lines.push(...renderViewBody(target, { indent: 1, prefix: "", used, classes }));
  }

  for (const cls of [...classes].sort()) {
    if (CLASS_DEFS[cls]) lines.push(`  classDef ${cls} ${CLASS_DEFS[cls]};`);
  }

  return `${lines.join("\n")}\n`;
}
