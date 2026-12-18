import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { createBuildOverview } from "./build-overview.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CORE_SOURCE = ["work-items.mjs", "assessment.mjs", "pricing.mjs", "review-scope.mjs", "performance.mjs", "operations.mjs", "core.mjs"].map(name =>
  readFileSync(resolve(__dirname, name), "utf8").replace(/^import .* from "\.\/[\w-]+\.mjs";\r?$/gm, "")
    .replace(/^export\s+(?=(?:const|function|let|var|class)\b)/gm, "")).join("\n");

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Runs in the exported page, including file://. Use browser primitives
// so the HTML needs neither a server nor a separate decompressor.
async function unpackStudioSpec(base64) {
  const app = document.getElementById("app");
  const es = document.documentElement.lang === "es";
  try {
    let bytes;
    if (Uint8Array.fromBase64) {
      bytes = Uint8Array.fromBase64(base64);
    } else {
      const raw = atob(base64);
      bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).json();
  } catch (error) {
    app.setAttribute("role", "alert");
    app.textContent = es
      ? "No se pudo abrir el informe comprimido. Vuelve a generarlo con build-ui --no-compress."
      : "Could not open the compressed report. Rebuild it with build-ui --no-compress.";
    throw error;
  }
}

/**
 * Renders a 100% offline, zero-CDN, standalone visual Infra Studio HTML file
 * from ANY project's infra-spec JSON (v1 or v2, ES or EN, any cloud/stack).
 *
 * Single Source of Truth: embeds `src/core.mjs` directly so Capacity, Cost, Diff,
 * Ticket generation, and Markdown export are mathematically identical to CLI & MCP.
 */
export function renderStudioHtml(spec, { compress = true, onLargeSpec } = {}) {
  const json = JSON.stringify(spec);
  const bytes = Buffer.byteLength(json);
  if (bytes > 10 * 1024 * 1024) onLargeSpec?.(bytes);
  const packed = compress && bytes > 512 * 1024;
  const payload = packed
    ? `await unpackStudioSpec("${gzipSync(json).toString("base64")}")`
    : json.replace(/</g, "\\u003c");
  const locale = String(spec.locale || spec.project?.locale || "en").toLowerCase().startsWith("es") ? "es" : "en";
  const title = `${spec.project?.name || "Project"} Infra Studio${spec.project?.org ? ` — ${spec.project.org}` : ""}`;

  const opening = packed
    ? `<div class="card row-between" role="status"><strong>${escapeHtml(title)}</strong>` +
      `<span class="muted">${locale === "es" ? "Abriendo el informe…" : "Opening report…"}</span></div>`
    : "";

  return String.raw`<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      color-scheme: dark;
      /* Dark Core — Calm Obsidian / Neutral Zinc */
      --background: #09090b;
      --content: #0c0c0f;
      --card: #111114;
      --card-elevated: #18181c;
      --sidebar: #141418;
      --surface-2: #19191f;
      --muted: #1c1c22;
      --border: #24242c;
      --border-subtle: #1b1b22;
      --active-pill: #252530;
      --active-pill-border: #383846;

      /* Typography Hierarchy */
      --foreground: #f4f4f5;
      --secondary-fg: #cbd5e1;
      --muted-foreground: #8e8e9a;

      /* Brand & Interactive Accent (Calm Indigo-Blue) */
      --primary: #5b8def;
      --primary-fg: #dce8ff;

      /* Desaturated Semantic Punctuation */
      --success: #2ea043;
      --success-fg: #7ee787;
      --warning: #d29922;
      --warning-fg: #e3b341;
      --error: #e5534b;
      --error-fg: #ff9492;
      --destructive: #e5534b;
      --code-foreground: #a5c4ff;

      /* Diff Tokens */
      --diff-add: #2ea043;
      --diff-add-bg: rgba(46, 160, 67, 0.12);
      --diff-del: #e5534b;
      --diff-del-bg: rgba(229, 83, 75, 0.12);
      --diff-mod: #5b8def;
      --diff-mod-bg: rgba(91, 141, 239, 0.12);

      /* SVG Topology Tokens */
      --svg-dot: rgba(255, 255, 255, 0.07);
      --svg-node-bg: #141418;
      --svg-node-top: #17171c;
      --svg-node-bot: #121216;
      --svg-ext-bg: #0e0e12;
      --svg-node-border: #2c2c36;
      --svg-chip-bg: #1b1b22;
      --svg-pill-bg: #111115;
      --svg-zone-fill: rgba(255, 255, 255, 0.014);
      --svg-zone-stroke: rgba(255, 255, 255, 0.11);
      --svg-edge: #636372;
      --svg-title: #f4f4f5;
      --svg-sub: #8e8e9a;

      /* Harmonious Data Viz Palette */
      --bar-cost: #5b8def;
      --chart-1: #5b8def;
      --chart-2: #38bdf8;
      --chart-3: #8b7cf6;
      --chart-4: #d29922;
      --chart-5: #64748b;
      --chart-6: #2ea043;

      --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.35);
      --radius: 9px;
      --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    [data-theme="light"] {
      color-scheme: light;
      /* Light Core — Crisp Architectural Paper */
      --background: #f8f8fa;
      --content: #f3f4f6;
      --card: #ffffff;
      --card-elevated: #ffffff;
      --sidebar: #f4f4f6;
      --surface-2: #f1f1f5;
      --muted: #ebebf0;
      --border: #e2e2e8;
      --border-subtle: #ededf2;
      --active-pill: #ffffff;
      --active-pill-border: #cfcfe0;

      --foreground: #111115;
      --secondary-fg: #27272a;
      --muted-foreground: #60606c;

      --primary: #2563eb;
      --primary-fg: #1d4ed8;

      --success: #1a7f37;
      --success-fg: #116329;
      --warning: #9a6700;
      --warning-fg: #7d4e00;
      --error: #cf222e;
      --error-fg: #a40e26;
      --destructive: #cf222e;
      --code-foreground: #1d4ed8;

      --diff-add: #1a7f37;
      --diff-add-bg: rgba(26, 127, 55, 0.09);
      --diff-del: #cf222e;
      --diff-del-bg: rgba(207, 34, 46, 0.09);
      --diff-mod: #2563eb;
      --diff-mod-bg: rgba(37, 99, 235, 0.09);

      --svg-dot: rgba(17, 17, 21, 0.08);
      --svg-node-bg: #ffffff;
      --svg-node-top: #ffffff;
      --svg-node-bot: #fafafa;
      --svg-ext-bg: #f5f5f8;
      --svg-node-border: #d4d4dc;
      --svg-chip-bg: #f4f4f7;
      --svg-pill-bg: #ffffff;
      --svg-zone-fill: rgba(17, 17, 21, 0.018);
      --svg-zone-stroke: rgba(17, 17, 21, 0.15);
      --svg-edge: #80808e;
      --svg-title: #111115;
      --svg-sub: #60606c;

      --bar-cost: #3b6fe8;
      --chart-1: #3b6fe8;
      --chart-2: #0ea5e9;
      --chart-3: #7c6cf0;
      --chart-4: #9a6700;
      --chart-5: #64748b;
      --chart-6: #1a7f37;

      --shadow-card: 0 1px 2px rgba(17, 17, 21, 0.04);
    }
    *, *::before, *::after { box-sizing: border-box; }
    ::-webkit-scrollbar { width: 8px; height: 8px; }
    ::-webkit-scrollbar-track { background: var(--background); }
    ::-webkit-scrollbar-thumb { background: var(--border); border-radius: 999px; }
    ::-webkit-scrollbar-thumb:hover { background: var(--muted-foreground); }
    html, body {
      margin: 0; padding: 0;
      background: var(--background);
      color: var(--foreground);
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    button, select, input { font-family: inherit; color: inherit; }
    button { cursor: pointer; }
    code, pre, .mono { font-family: var(--font-mono); }

    /* Layout primitives */
    .shell { max-width: 1460px; margin: 0 auto; padding: 16px 18px 36px; display: flex; flex-direction: column; gap: 14px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 14px 16px; box-shadow: var(--shadow-card); }
    .subcard { background: var(--sidebar); border: 1px solid var(--border); border-radius: 8px; padding: 12px 14px; }
    .row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .col { display: flex; flex-direction: column; gap: 12px; }
    .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    .grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
    .grid-topo { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: 14px; align-items: start; }
    .grid-compare-side { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    @media (max-width: 1120px) {
      .grid-topo { grid-template-columns: minmax(0, 1fr); }
      .grid-compare-side { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 860px) {
      .grid-2, .grid-3, .grid-4 { grid-template-columns: minmax(0, 1fr); }
    }
    .hidden { display: none !important; }
    .muted { color: var(--muted-foreground); }
    .xs { font-size: 11.5px; }
    .sm { font-size: 12.5px; }
    .lg { font-size: 16px; font-weight: 700; }
    .xl { font-size: 20px; font-weight: 800; }
    .bold { font-weight: 700; }
    .semibold { font-weight: 600; }
    .nowrap { white-space: nowrap; }
    .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

    /* Interactive controls */
    .btn {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 6px 11px; border-radius: 7px; font-size: 12px; font-weight: 600;
      border: 1px solid var(--border); background: var(--sidebar); color: var(--foreground);
      transition: border-color .15s, background .15s;
    }
    .btn:hover { border-color: color-mix(in srgb, var(--primary) 65%, var(--border)); background: var(--muted); }
    .btn.active, .btn-primary {
      background: color-mix(in srgb, var(--primary) 16%, var(--sidebar));
      border-color: color-mix(in srgb, var(--primary) 65%, transparent);
      color: var(--primary-fg);
    }
    .btn-danger {
      background: color-mix(in srgb, var(--error) 14%, var(--sidebar));
      border-color: color-mix(in srgb, var(--error) 55%, transparent);
      color: var(--error-fg);
    }
    .btn-sm { padding: 4px 8px; font-size: 11px; }
    .btn-icon { padding: 4px 7px; font-size: 12px; min-width: 26px; justify-content: center; }
    .select-sm { padding: 4px 8px; font-size: 11.5px; }
    .tabs { display: flex; flex-wrap: wrap; gap: 4px; border-top: 1px solid var(--border); padding-top: 10px; }
    .tab-btn {
      padding: 5px 11px; border-radius: 7px; font-size: 12.5px; font-weight: 600;
      border: 1px solid transparent; background: transparent; color: var(--muted-foreground);
      transition: color .15s, background .15s, border-color .15s;
    }
    .tab-btn:hover { color: var(--foreground); background: var(--muted); }
    .tab-btn.active {
      background: var(--active-pill);
      color: var(--foreground);
      border-color: var(--active-pill-border);
    }
    .select, .input {
      background: var(--sidebar); border: 1px solid var(--border); border-radius: 7px;
      padding: 6px 10px; font-size: 12.5px; color: var(--foreground); outline: none;
    }
    .select:focus, .input:focus { border-color: var(--primary); }
    input[type="range"] {
      -webkit-appearance: none; appearance: none; width: 100%; height: 6px;
      border-radius: 999px; background: var(--muted); outline: none; cursor: pointer;
    }
    input[type="range"]::-webkit-slider-thumb {
      -webkit-appearance: none; appearance: none; width: 15px; height: 15px;
      border-radius: 50%; background: var(--primary); border: 2px solid var(--card);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary) 35%, transparent);
      transition: transform .12s ease, box-shadow .12s ease;
    }
    input[type="range"]::-webkit-slider-thumb:hover {
      transform: scale(1.14);
      box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary) 35%, transparent);
    }
    input[type="range"]::-moz-range-thumb {
      width: 15px; height: 15px; border-radius: 50%; background: var(--primary);
      border: 2px solid var(--card); cursor: pointer;
    }
    input[type="checkbox"] { accent-color: var(--primary); cursor: pointer; width: 15px; height: 15px; }
    .num { font-variant-numeric: tabular-nums; }
    .toolbar-group {
      display: inline-flex; align-items: center; padding: 2px; gap: 2px;
      background: var(--sidebar); border: 1px solid var(--border); border-radius: 8px;
    }
    .toolbar-group .btn { border: 1px solid transparent; background: transparent; color: var(--muted-foreground); padding: 4px 9px; border-radius: 6px; }
    .toolbar-group .btn:hover { background: var(--muted); border-color: transparent; color: var(--foreground); }
    .toolbar-group .btn.active {
      background: var(--active-pill);
      border-color: var(--active-pill-border);
      color: var(--foreground);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
    }

    /* Badges & Status */
    .badge {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600;
      white-space: nowrap; line-height: 1.4;
    }
    .badge-neutral { background: var(--surface-2); color: var(--muted-foreground); border: 1px solid var(--border); }
    .badge-critical { background: color-mix(in srgb, var(--error) 12%, transparent); color: var(--error-fg); border: 1px solid color-mix(in srgb, var(--error) 38%, transparent); }
    .badge-high, .badge-warn { background: color-mix(in srgb, var(--warning) 12%, transparent); color: var(--warning-fg); border: 1px solid color-mix(in srgb, var(--warning) 38%, transparent); }
    .badge-medium, .badge-primary { background: color-mix(in srgb, var(--primary) 12%, transparent); color: var(--primary-fg); border: 1px solid color-mix(in srgb, var(--primary) 35%, transparent); }
    .badge-low { background: color-mix(in srgb, var(--muted-foreground) 12%, transparent); color: var(--muted-foreground); border: 1px solid color-mix(in srgb, var(--muted-foreground) 30%, transparent); }
    .badge-ok { background: color-mix(in srgb, var(--success) 12%, transparent); color: var(--success-fg); border: 1px solid color-mix(in srgb, var(--success) 38%, transparent); }
    .kbd { font-family: var(--font-mono); font-size: 10px; padding: 1px 5px; border-radius: 4px; border: 1px solid var(--border); background: var(--sidebar); color: var(--muted-foreground); }
    .dot { width: 6px; height: 6px; border-radius: 50%; display: inline-block; flex-shrink: 0; }

    /* Quiet Inline Header Metric Cluster */
    .metric-cluster {
      display: inline-flex; align-items: stretch;
      background: var(--sidebar); border: 1px solid var(--border); border-radius: 8px;
      padding: 4px 2px;
    }
    .metric-item {
      display: flex; flex-direction: column; justify-content: center; gap: 1px;
      padding: 2px 12px;
    }
    #cost-headline { max-width: 19rem; white-space: normal; font-size: 13px; }
    #cost-total-badge { white-space: normal; line-height: 1.4; }
    .metric-item + .metric-item { border-left: 1px solid var(--border); }
    .metric-label { font-size: 10px; color: var(--muted-foreground); text-transform: uppercase; letter-spacing: .05em; font-weight: 600; line-height: 1.2; }
    .metric-val { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 700; color: var(--foreground); font-variant-numeric: tabular-nums; letter-spacing: -0.015em; line-height: 1.3; }

    /* Quiet Status Strip & Banners */
    .banner { border-radius: 8px; padding: 9px 13px; font-size: 12.5px; border: 1px solid var(--border); }
    .banner-warning { background: color-mix(in srgb, var(--warning) 8%, var(--card)); border-color: color-mix(in srgb, var(--warning) 35%, transparent); }
    .banner-ok { background: color-mix(in srgb, var(--success) 8%, var(--card)); border-color: color-mix(in srgb, var(--success) 35%, transparent); }
    .banner-critical { background: color-mix(in srgb, var(--error) 8%, var(--card)); border-color: color-mix(in srgb, var(--error) 35%, transparent); }

    .status-strip {
      display: flex; align-items: center; gap: 9px;
      padding: 8px 12px; font-size: 12px; line-height: 1.4;
      background: var(--sidebar);
      border: 1px solid var(--border);
      border-left: 2.5px solid var(--strip-accent, var(--border));
      border-radius: 7px;
      color: var(--muted-foreground);
    }
    .status-strip strong { color: var(--foreground); font-weight: 600; }

    /* Topology SVG Canvas */
    .canvas-wrap {
      position: relative;
      background-color: var(--content);
      background-image: radial-gradient(var(--svg-dot) 1px, transparent 1px);
      background-size: 18px 18px;
      border: 1px solid var(--border);
      border-radius: 9px;
      overflow: hidden;
    }
    .canvas-header {
      height: 34px;
      padding: 0 12px;
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      background: var(--card);
      border-bottom: 1px solid var(--border);
    }
    .cmp-pill {
      display: inline-flex; align-items: center; justify-content: center;
      width: 18px; height: 18px; border-radius: 4px;
      font-family: var(--font-mono); font-size: 10.5px; font-weight: 700;
      background: var(--surface-2); border: 1px solid var(--border); color: var(--secondary-fg);
      flex-shrink: 0;
    }
    .canvas-viewport { width: 100%; overflow: auto; cursor: grab; }
    .canvas-viewport:active { cursor: grabbing; }
    .canvas-svg { display: block; width: 100%; height: auto; transform-origin: 0 0; transition: transform .12s ease-out; }
    .build-nav { display:flex; align-items:center; flex-wrap:wrap; gap:6px; min-width:0; }
    .build-nav .input { width:min(215px,100%); }
    .build-refs { border-top:1px solid var(--border); padding-top:10px; }
    .build-ref { display:grid; grid-template-columns: minmax(0,1.1fr) minmax(0,1fr) minmax(0,1fr); gap:8px; padding:6px 0; align-items:center; border-bottom:1px solid var(--border); overflow-wrap:anywhere; }
    .build-ref button, .build-nav button { white-space:normal; overflow-wrap:anywhere; text-align:left; }
    .build-ref button { justify-content:start; }
    .build-overview .canvas-svg { min-width:680px; }
    .build-overview .node-group:focus-visible .node-rect { stroke:var(--primary); stroke-width:3; }
    .build-inspector { max-height:720px; overflow:auto; overflow-wrap:anywhere; }
    @media (max-width:680px) { .build-ref { grid-template-columns:1fr; } }
    .node-group { cursor: pointer; transition: opacity 0.16s ease; }
    .node-group:hover .node-rect { stroke-width: 1.9px; }
    .node-group.is-dimmed { opacity: 0.35; }
    .node-group.is-step-dimmed { opacity: 0.58; }
    .node-group.is-blast-dimmed { opacity: 0.34; }
    .node-drill-pill, .node-compare-drill-pill { cursor: pointer; }
    .node-drill-pill:hover rect { stroke: var(--primary); stroke-width: 1.2px; }
    .node-compare-drill-pill:hover rect { stroke: var(--diff-mod); stroke-opacity: 0.9; stroke-width: 1.2px; }
    .edge-group { transition: opacity 0.16s ease; }
    .edge-group.is-dimmed { opacity: 0.35; }
    .edge-group.is-blast-dimmed { opacity: 0.2; }
    .blast-evidence { overflow-wrap: anywhere; margin: 0 2px 5px; }
    .blast-evidence summary { cursor: pointer; color: var(--muted-foreground); }
    .blast-evidence pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 10em; overflow: auto; }
    .blast-pill {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      width: 100%; text-align: left;
      padding: 6px 9px; border-radius: 7px; font-size: 12px;
      border: 1px solid var(--border); background: var(--sidebar); color: var(--foreground);
      transition: border-color .14s, background .14s;
    }
    .blast-pill:hover {
      border-color: color-mix(in srgb, var(--warning) 60%, var(--border));
      background: var(--muted);
    }
    .blast-pill-direct { border-left: 2.5px solid var(--warning); }
    .blast-pill-trans { border-left: 2.5px dashed var(--warning); }
    .step-badge-hit { cursor: pointer; }
    .step-badge-hit:hover circle { stroke: var(--primary); }
    .breadcrumb-bar {
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      padding: 6px 10px; border-radius: 7px;
      background: var(--sidebar); border: 1px solid var(--border);
    }
    .crumb-btn {
      background: transparent; border: none; padding: 2px 6px; border-radius: 5px;
      color: var(--muted-foreground); font-size: 12px; font-weight: 500;
      transition: color .14s, background .14s;
    }
    .crumb-btn:hover { color: var(--foreground); background: var(--muted); }
    .flow-playback-bar {
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      padding: 7px 11px; border-radius: 7px;
      background: var(--sidebar); border: 1px solid var(--border);
      border-left: 2.5px solid var(--primary);
    }
    .step-dot {
      width: 21px; height: 21px; border-radius: 999px;
      font-family: var(--font-mono); font-size: 10.5px; font-weight: 700;
      display: inline-flex; align-items: center; justify-content: center;
      border: 1px solid var(--border); background: var(--surface-2); color: var(--secondary-fg);
      padding: 0; transition: border-color .14s, background .14s, color .14s;
    }
    .step-dot:hover { border-color: var(--primary); color: var(--foreground); }
    .step-dot.active { background: var(--primary); border-color: var(--primary); color: #ffffff; }
    .empty-compare-pane {
      min-height: 260px; display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 6px; padding: 24px; text-align: center; color: var(--muted-foreground);
    }
    .edge-label-hover-only { opacity: 0; transition: opacity 0.15s ease; pointer-events: none; }
    .edge-group.is-hot .edge-label-hover-only { opacity: 1 !important; }
    .canvas-svg.has-hover .node-group:not(.is-hot) { opacity: 0.28; }
    .canvas-svg.has-hover .edge-group:not(.is-hot) { opacity: 0.14 !important; }
    .canvas-svg.has-hover .node-group.is-hot { opacity: 1 !important; }
    .canvas-svg.has-hover .edge-group.is-hot { opacity: 1 !important; }
    .edge-flow { stroke-dasharray: 5 5; animation: flowDash 2.8s linear infinite; }
    @keyframes flowDash { to { stroke-dashoffset: -20; } }
    .pulse-ring { animation: pulseRing 3.4s ease-out infinite; transform-box: fill-box; transform-origin: center; }
    @keyframes pulseRing { 0% { transform: scale(1); opacity: 0.5; } 100% { transform: scale(2.1); opacity: 0; } }

    /* Compare Diff Matrix */
    .diff-row {
      display: flex; align-items: flex-start; gap: 8px;
      padding: 6px 8px; border-radius: 6px;
      border: 1px solid transparent;
      transition: background .12s, border-color .12s;
      cursor: default;
    }
    .diff-row:hover { background: var(--muted); border-color: var(--border); }
    .diff-gutter {
      font-family: var(--font-mono); font-size: 11px; font-weight: 700;
      width: 18px; height: 18px; border-radius: 4px;
      display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
      margin-top: 1px;
    }
    .diff-gutter-add { background: var(--diff-add-bg); color: var(--diff-add); }
    .diff-gutter-del { background: var(--diff-del-bg); color: var(--diff-del); }
    .diff-gutter-mod { background: var(--diff-mod-bg); color: var(--diff-mod); }
    .diff-delta-line {
      font-family: var(--font-mono); font-size: 10.8px; line-height: 1.45;
      color: var(--muted-foreground);
      display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px;
    }
    .diff-key { color: var(--muted-foreground); opacity: 0.8; }
    .diff-old { color: color-mix(in srgb, var(--diff-del) 55%, var(--muted-foreground)); }
    .diff-new { color: var(--foreground); }
    .diff-code-chip {
      display: inline-block; font-family: var(--font-mono); font-size: 10.5px;
      padding: 1px 6px; border-radius: 4px;
      background: var(--surface-2); border: 1px solid var(--border); color: var(--secondary-fg);
    }

    /* Tables */
    .table-wrap { width: 100%; overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; }
    #findings-page .table-wrap { max-height: 54vh; }
    #findings-page th { position: sticky; top: 0; background: var(--card); }
    .native-file { color: var(--code-foreground); overflow-wrap: anywhere; }
    details[data-sites] { min-width: 155px; font-size: 12px; margin-top: 5px; }
    details[data-sites] summary { cursor: pointer; color: var(--primary); font-weight: 600; }
    .site-page { margin-top: 8px; }
    .native-sites { list-style: none; padding: 0; margin: 6px 0 0; }
    .native-sites li { display: flex; gap: 12px; justify-content: space-between; padding: 5px 0; border-top: 1px solid var(--border-subtle); }
    [data-pager]:disabled { opacity: 0.5; cursor: default; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th { text-align: left; padding: 9px 11px; background: var(--sidebar); color: var(--muted-foreground); font-size: 11px; text-transform: uppercase; letter-spacing: .04em; border-bottom: 1px solid var(--border); white-space: nowrap; }
    td { padding: 9px 11px; border-bottom: 1px solid var(--border-subtle); vertical-align: top; }
    tr:last-child td { border-bottom: none; }
    tr:hover td { background: color-mix(in srgb, var(--muted) 45%, transparent); }

    /* Bars */
    .bar-track-wrap { position: relative; padding: 2px 0; }
    .bar-track { height: 10px; border-radius: 999px; background: var(--muted); overflow: hidden; display: flex; }
    .bar-track-overflow { box-shadow: 0 0 0 1.5px color-mix(in srgb, var(--error) 55%, transparent); background: color-mix(in srgb, var(--error) 10%, var(--muted)); }
    .bar-fill { height: 100%; transition: width .2s ease; }
    .bar-limit-marker {
      position: absolute; top: -2px; bottom: -2px; width: 2px;
      background: var(--error); border-radius: 1px; z-index: 2; pointer-events: none;
    }

    /* Markdown Prose */
    .md-prose h1 { font-size: 1.35rem; font-weight: 800; margin: 0 0 .8rem; }
    .md-prose h2 { font-size: 1.08rem; font-weight: 700; margin: 1.4rem 0 .55rem; padding-bottom: .35rem; border-bottom: 1px solid var(--border); }
    .md-prose h3 { font-size: .95rem; font-weight: 700; margin: 1rem 0 .35rem; color: var(--secondary-fg); }
    .md-prose p { margin: 0 0 .65rem; }
    .md-prose ul, .md-prose ol { margin: .35rem 0 .8rem 1.3rem; padding: 0; }
    .md-prose li { margin-bottom: .3rem; }
    .md-prose code { font-size: 12px; padding: 1px 5px; border-radius: 4px; background: color-mix(in srgb, var(--muted-foreground) 14%, transparent); color: var(--code-foreground); }
    .md-prose pre { font-size: 12px; padding: 10px 12px; border-radius: 8px; background: var(--sidebar); border: 1px solid var(--border); overflow-x: auto; margin: .65rem 0; }
    .md-prose pre code { background: transparent; padding: 0; color: var(--foreground); }
    .md-prose blockquote { border: 1px solid var(--border); border-left: 2.5px solid var(--primary); background: var(--sidebar); padding: 9px 13px; border-radius: 7px; margin: .7rem 0; color: var(--secondary-fg); }
    .md-prose table { margin: .75rem 0; border: 1px solid var(--border); border-radius: 6px; }
    .md-prose td:first-child { white-space: nowrap; }
    .toast {
      position: fixed; bottom: 20px; right: 20px; z-index: 999;
      background: var(--card-elevated); color: var(--foreground);
      border: 1px solid var(--primary); border-radius: 8px; padding: 9px 14px;
      font-size: 12.5px; font-weight: 600; box-shadow: 0 10px 25px rgba(0,0,0,.45);
      opacity: 0; pointer-events: none; transition: opacity .2s ease;
    }
    .toast.show { opacity: 1; }
  </style>
</head>
<body>
  <div id="app" class="shell">${opening}</div>
  <div id="toast" class="toast"></div>

  <script>
  (${packed ? "async " : ""}function () {
    "use strict";

    // ===== Embedded Pure Core Engine (Single Source of Truth with CLI & MCP) =====
    ${CORE_SOURCE}
    ${createBuildOverview.toString()}

    // ===== Loaded Project Spec (Mutable for runtime Import JSON) =====
    ${packed ? unpackStudioSpec.toString() : ""}
    let SPEC = ${payload};
    let SOURCE_SPEC = SPEC;
    SPEC = assessmentView(SOURCE_SPEC);
    let LOCALE = getLocale(SPEC);

    const UI_I18N = {
      en: {
        studioTag: "Infra Studio",
        kpiCritical: "Critical",
        kpiHigh: "High",
        kpiNodes: "Nodes",
        kpiCost: "Est. Cost",
        tabs: {
          topology: "1. Topology & Diff",
          capacity: "2. Capacity & Cost",
          multicloud: "3. Multi-Cloud & Self-Hosted",
          iam: "4. IAM, Risks & Tickets",
          compliance: "5. Privacy & Contracts",
          markdown: "6. Report, CLI & MCP",
        },
        envLabel: "Environment",
        modeSingle: "Single",
        modeCompare: "Compare A ⇄ B",
        flowLabel: "Flow",
        labelsLabel: "Labels",
        labelsAll: "All",
        labelsCompact: "Active Only",
        zoomFit: "Fit",
        legendOk: "Healthy",
        legendWarn: "Risk / SPOF",
        legendCritical: "Blocker",
        inspectorHint: "Click any node to inspect runtime, source files, and linked findings",
        inspectorRole: "Role",
        inspectorTech: "Stack / Runtime",
        inspectorScaling: "Scaling & Limits",
        inspectorFiles: "Code Evidence",
        inspectorNotes: "Audit Notes",
        inspectorFindings: "Linked Findings",
        noFindings: "No findings linked to this component.",
        compareBase: "Base (A)",
        compareTarget: "Target (B)",
        compareFlip: "Flip (100%)",
        compareStacked: "Stacked",
        compareSide: "Side-by-Side",
        compareFocusDelta: "Focus Δ",
        exportDiffJson: "ADR JSON",
        copyAdrPrompt: "Copy Agent Prompt",
        exportEnvJson: "Export Env JSON",
        diffTitle: "Architectural Diff",
        addedNodes: "Topology Lifecycle",
        removedNodes: "Removed",
        changedNodes: "Modified Components",
        edgeChanges: "Route & Edge Deltas",
        rationaleTitle: "Architectural Decisions & Trade-offs",
        whyDecision: "Why this decision (code evidence):",
        hybridNuance: "Recommended hybrid / phased path:",
        tradeoffs: "Trade-offs & caveats:",
        capResetCurrent: "Current",
        capApplyRec: "Recommended",
        capPeak: "Peak Utilization",
        costTitle: "Monthly Cost Estimator",
        costScenarios: "Scenarios",
        costPerUnit: (u) => "Cost / " + u,
        costBilling: "Compute Billing",
        costSla: "Availability Tier",
        statelessTitle: "Stateless vs. Stateful — Horizontal Decoupling Matrix",
        stagesTitle: "Progressive Horizontal Scaling Roadmap",
        testsTitle: "Capacity & Chaos Test Plan",
        scaleToZeroTitle: "Scale-to-Zero Reality Check",
        canZero: "Can Scale to Zero",
        cannotZero: "Cannot Scale to Zero in Prod",
        selfHostedTitle: "Self-Hosted, Bare-Metal & Cloud Graduation Playbook",
        ingressTitle: "Ingress & Exposure Options",
        addonsTitle: "Recommended Self-Hosted Add-On Services",
        bareMetalTitle: "Bare-Metal / VPS Hardening Checklist",
        graduationTitle: "Phased Cloud Graduation Triggers",
        ilbTitle: "Internal Load Balancer (ILB) Verdict",
        ilbNeeded: "ILB Needed Now",
        ilbNotNeeded: "ILB Not Needed Yet",
        sepTitle: "Environment & Secret Separation Principles",
        saTitle: "Service Accounts (Least Privilege)",
        findingsTitle: "Risk Matrix & Code Findings",
        allSev: "All Severities",
        allRepos: "All Repos / Services",
        searchPlaceholder: "Filter findings by keyword, file, ID...",
        exportJira: "Jira CSV",
        exportLinear: "Linear CSV",
        copyTicketsMd: "Copy Tickets MD",
        checklistTitle: "Pre-Production Readiness Checklist",
        gdprTitle: "Data Protection & Privacy Readiness Scorecard",
        reprocessTitle: "Reprocessing / Replay vs. Erasure Risks",
        customersTitle: "Customer Segment Readiness",
        contractsTitle: "Contractual & Legal Safeguards Checklist",
        copyMd: "Copy Full Markdown",
        downloadMd: "Download .md",
        cliMcpTitle: "UNIX CLI, MCP Server & openai/mcpfs Cheatsheet",
        copied: "Copied to clipboard",
        downloaded: "Download started",
        notApplicableLabel: "Not Applicable for This Architecture",
        noChanges: "No differences in this category.",
        back: "Back",
        backToCompare: "Back to Container Compare",
        openInternals: (n) => "Open Internals (" + n + " components) →",
        compareInternals: (n) => "Compare Internals (Δ " + n + ") →",
        allSteps: "All Steps",
        stepOf: (cur, total) => "Step " + cur + " / " + total,
        jumpToView: (lvl) => "Jump to " + lvl + " View →",
        walkthroughLabel: "Steps",
        externalBoundary: "External",
        noChildView: "No internal view defined in this environment.",
        doubleClickHint: "Double-click ⊞ nodes to drill in",
        exportSvg: "Export SVG",
        exportPng: "Export PNG (2×)",
        blastRadius: "Blast Radius",
        blastToggleHint: "Toggle failure simulation (B)",
        simulateFailure: "Simulate Failure (Blast Radius)",
        exitBlastRadius: "Exit Blast Radius",
        exitEsc: "Exit (Esc)",
        blastBannerTitle: (lbl) => "Failure Simulation: " + lbl + " down",
        blastBannerDetail: (d, t, f) => d + " direct · " + t + " transitive components impacted · " + f + " linked findings",
        blastDownBadge: "DOWN",
        blastHop1Badge: "HOP 1",
        blastHop2Badge: "HOP 2",
        blastOriginStatus: "Failure Origin",
        blastDirectTitle: "Direct Impacted (Hop 1)",
        blastTransitiveTitle: "Transitive Impacted (Hop 2+)",
        blastUnverified: "Nodes in this view without observed dependents",
        blastInferred: "Inferred",
        blastNoOwner: "No owner recorded",
        blastModel: "Possible impact in the model. Runtime failure is unverified.",
        blastChildViews: "Impacted L3 Internals",
        blastLinkedFindings: "SPOF & Failover Findings",
        blastNoDirect: "No dependents observed.",
        blastNoTransitive: "No transitive links observed.",
        blastClickToPivot: "Click any node to pivot failure origin",
        blastDirectionUp: "caller",
        blastDirectionDown: "downstream",
        blastVia: "via",
        blastInternalsCount: (n) => n + " internals",
        exportPngError: "PNG export failed",
        exportSvgEmpty: "No topology diagram to export",
      },
      es: {
        studioTag: "Infra Studio",
        kpiCritical: "Críticos",
        kpiHigh: "Altos",
        kpiNodes: "Nodos",
        kpiCost: "Costo Est.",
        tabs: {
          topology: "1. Topología y Diff",
          capacity: "2. Capacidad y Costos",
          multicloud: "3. Multi-Cloud y Self-Hosted",
          iam: "4. IAM, Riesgos y Tickets",
          compliance: "5. GDPR y Contratos",
          markdown: "6. Reporte MD, CLI y MCP",
        },
        envLabel: "Entorno",
        modeSingle: "Única",
        modeCompare: "Comparar A ⇄ B",
        flowLabel: "Flujo",
        labelsLabel: "Etiquetas",
        labelsAll: "Todas",
        labelsCompact: "Solo Activas",
        zoomFit: "Ajustar",
        legendOk: "Sólido",
        legendWarn: "Riesgo / SPOF",
        legendCritical: "Bloqueante",
        inspectorHint: "Clic en cualquier nodo para inspeccionar runtime, código fuente y hallazgos",
        inspectorRole: "Rol",
        inspectorTech: "Stack / Runtime",
        inspectorScaling: "Escalado y Límites",
        inspectorFiles: "Evidencia en Código",
        inspectorNotes: "Notas de Auditoría",
        inspectorFindings: "Hallazgos Asociados",
        noFindings: "Sin hallazgos vinculados a este componente.",
        compareBase: "Base (A)",
        compareTarget: "Objetivo (B)",
        compareFlip: "Flip (100%)",
        compareStacked: "Apilado",
        compareSide: "Lado a Lado",
        compareFocusDelta: "Enfocar Δ",
        exportDiffJson: "ADR JSON",
        copyAdrPrompt: "Copiar Prompt Agente",
        exportEnvJson: "Exportar Entorno JSON",
        diffTitle: "Diferencias Arquitectónicas",
        addedNodes: "Ciclo de Vida de Nodos",
        removedNodes: "Eliminados",
        changedNodes: "Componentes Modificados",
        edgeChanges: "Deltas de Rutas y Enlaces",
        rationaleTitle: "Decisiones y Trade-offs Detrás de Este Cambio",
        whyDecision: "Por qué tomamos esta decisión (evidencia en código):",
        hybridNuance: "Variante híbrida / ruta recomendada:",
        tradeoffs: "Trade-offs y cuándo NO aplicarla:",
        capResetCurrent: "Estado Actual",
        capApplyRec: "Recomendado",
        capPeak: "Pico de Uso",
        costTitle: "Estimador de Costo Mensual",
        costScenarios: "Escenarios",
        costPerUnit: (u) => "Costo / " + u,
        costBilling: "Facturación Cómputo",
        costSla: "Disponibilidad / SLA",
        statelessTitle: "¿Somos Stateless o Stateful? — Matriz de Desacople Horizontal",
        stagesTitle: "Hoja de Ruta de Escalado Horizontal",
        testsTitle: "Plan de Pruebas de Capacidad y Caos",
        scaleToZeroTitle: "Realidad del Scale-to-Zero",
        canZero: "Sí escala a 0",
        cannotZero: "No escala a 0 en producción",
        selfHostedTitle: "Playbook Self-Hosted, Bare-Metal y Graduación a Cloud",
        ingressTitle: "Opciones de Exposición / Ingress",
        addonsTitle: "Servicios Add-On Recomendados en Self-Hosted",
        bareMetalTitle: "Checklist de Hardening Bare-Metal / VPS",
        graduationTitle: "Criterios de Graduación por Fases a Cloud",
        ilbTitle: "Veredicto Internal Load Balancer (ILB)",
        ilbNeeded: "ILB Necesario Hoy",
        ilbNotNeeded: "ILB No Necesario Aún",
        sepTitle: "Principios de Separación de Entornos y Secretos",
        saTitle: "Service Accounts (Mínimo Privilegio)",
        findingsTitle: "Matriz de Riesgos y Hallazgos en Código",
        allSev: "Todas las severidades",
        allRepos: "Todos los repos / servicios",
        searchPlaceholder: "Filtrar hallazgos por palabra, archivo, ID...",
        exportJira: "Jira CSV",
        exportLinear: "Linear CSV",
        copyTicketsMd: "Copiar Tickets MD",
        checklistTitle: "Checklist Pre-Producción",
        gdprTitle: "Preparación GDPR / Protección de Datos",
        reprocessTitle: "Riesgos de Reprocesamiento vs. Borrado",
        customersTitle: "Preparación por Segmento de Cliente",
        contractsTitle: "Checklist Contractual y Legal",
        copyMd: "Copiar Markdown Completo",
        downloadMd: "Descargar .md",
        cliMcpTitle: "Guía Rápida UNIX CLI, Servidor MCP y openai/mcpfs",
        copied: "Copiado al portapapeles",
        downloaded: "Descarga iniciada",
        notApplicableLabel: "No Aplica para Esta Arquitectura",
        noChanges: "Sin cambios en esta categoría.",
        back: "Volver",
        backToCompare: "Volver a Comparativa",
        openInternals: (n) => "Ver Internals (" + n + " componentes) →",
        compareInternals: (n) => "Comparar Internals (Δ " + n + ") →",
        allSteps: "Todos",
        stepOf: (cur, total) => "Paso " + cur + " / " + total,
        jumpToView: (lvl) => "Ir a Vista " + lvl + " →",
        walkthroughLabel: "Pasos",
        externalBoundary: "Externo",
        noChildView: "Sin vista interna definida en este entorno.",
        doubleClickHint: "Doble clic en nodos ⊞ para explorar",
        exportSvg: "Exportar SVG",
        exportPng: "Exportar PNG (2×)",
        blastRadius: "Radio de Impacto",
        blastToggleHint: "Alternar simulación de fallo (B)",
        simulateFailure: "Simular Fallo (Radio de Impacto)",
        exitBlastRadius: "Salir de Radio de Impacto",
        exitEsc: "Salir (Esc)",
        blastBannerTitle: (lbl) => "Simulación de Fallo: " + lbl + " caído",
        blastBannerDetail: (d, t, f) => d + " directos · " + t + " transitivos afectados · " + f + " hallazgos vinculados",
        blastDownBadge: "CAÍDO",
        blastHop1Badge: "SALTO 1",
        blastHop2Badge: "SALTO 2",
        blastOriginStatus: "Origen del Fallo",
        blastDirectTitle: "Impacto Directo (Salto 1)",
        blastTransitiveTitle: "Impacto Transitivo (Salto 2+)",
        blastUnverified: "Nodos de la vista sin dependientes observados",
        blastInferred: "Inferencia",
        blastNoOwner: "Sin responsable registrado",
        blastModel: "Impacto posible según el modelo. El fallo real no está verificado.",
        blastChildViews: "Internals L3 Afectados",
        blastLinkedFindings: "Hallazgos SPOF y Failover",
        blastNoDirect: "No se observaron dependientes.",
        blastNoTransitive: "No se observaron enlaces transitivos.",
        blastClickToPivot: "Clic en cualquier nodo para cambiar origen del fallo",
        blastDirectionUp: "cliente",
        blastDirectionDown: "dependiente",
        blastVia: "vía",
        blastInternalsCount: (n) => n + " internos",
        exportPngError: "Error al exportar PNG",
        exportSvgEmpty: "No hay diagrama de topología para exportar",
      },
    };
    let T = UI_I18N[LOCALE] || UI_I18N.en;

    let ENV_KEYS = Object.keys(SPEC.environments || {});
    let CM = normalizeCapacityModel(SPEC);
    let COST_M = SPEC.costModel || {};
    let IS_FORMULA_COST = COST_M.mode === "formula" || (Array.isArray(COST_M.lineItems) && COST_M.lineItems.length > 0);

    function checklistKey() {
      return "infra-lens-chk:" + (SPEC.project?.id || "default") +
        (SPEC.activeAssessment ? ":" + (SPEC.scanMeta?.snapshotId || "review") + ":" + SPEC.activeAssessment.id : "");
    }
    function loadChecklistState() {
      const base = Object.fromEntries((SPEC.checklist || []).map((c) => [c.id, Boolean(c.done)]));
      try {
        const saved = JSON.parse(localStorage.getItem(checklistKey()) || "{}");
        return { ...base, ...saved };
      } catch {
        return base;
      }
    }

    function saveChecklistState() {
      try {
        localStorage.setItem(checklistKey(), JSON.stringify(state.checklistState));
      } catch {}
    }

    const _hp = new URLSearchParams(String(window.location.hash || "").replace(/^#/, ""));
    const _initTab = _hp.get("tab") && UI_I18N.en.tabs[_hp.get("tab")] ? _hp.get("tab") : "topology";
    const _rawHashView = _hp.get("view");
    let _initView = _rawHashView && SPEC.views && SPEC.views[_rawHashView] ? _rawHashView : null;
    const _profileEnv = SPEC.activeAssessment?.profiles?.length === 1 ? SPEC.activeAssessment.profiles[0].environment : null;
    let _initEnv = _hp.get("env") && SPEC.environments?.[_hp.get("env")]
      ? _hp.get("env")
      : (_initView && SPEC.views[_initView]?.parentEnv && SPEC.environments?.[SPEC.views[_initView].parentEnv]
        ? SPEC.views[_initView].parentEnv
        : (_profileEnv && SPEC.environments?.[_profileEnv] ? _profileEnv : (SPEC.defaultEnv && SPEC.environments?.[SPEC.defaultEnv] ? SPEC.defaultEnv : ENV_KEYS[0])));
    const _rawFlow = _hp.get("flow");
    const _validFlows = new Set([
      "all",
      ...Object.keys(SPEC.flowLabels || {}),
      ...Object.keys(SPEC.flowDescriptions || {}),
      ...Object.keys(SPEC.flowSteps || {}),
    ]);
    const _initFlow = _rawFlow && _validFlows.has(_rawFlow) ? _rawFlow : "all";
    const _rawStep = Number(_hp.get("step") || 0);
    const _initWalk = _initFlow !== "all" ? getFlowWalkthrough(SPEC, _initFlow) : { found: false, steps: [] };
    const _initStep = _initWalk.found && Number.isInteger(_rawStep) && _rawStep > 0 && _initWalk.steps.some((s) => s.step === _rawStep) ? _rawStep : 0;
    if (_initStep > 0 && !_rawHashView) {
      const _stObj = _initWalk.steps.find((s) => s.step === _initStep);
      if (_stObj) {
        if (_stObj.isChildView && SPEC.views && SPEC.views[_stObj.viewId]) {
          _initView = _stObj.viewId;
          if (_stObj.parentEnv && SPEC.environments?.[_stObj.parentEnv]) _initEnv = _stObj.parentEnv;
        } else if (SPEC.environments?.[_stObj.viewId]) {
          _initEnv = _stObj.viewId;
          _initView = null;
        }
      }
    }
    const _rawCmpViewA = _hp.get("compareViewA");
    const _rawCmpViewB = _hp.get("compareViewB");
    const _initCompareViewA = _rawCmpViewA && SPEC.views && SPEC.views[_rawCmpViewA] ? _rawCmpViewA : null;
    const _initCompareViewB = _rawCmpViewB && SPEC.views && SPEC.views[_rawCmpViewB] ? _rawCmpViewB : null;
    const _initCompareMode = _hp.get("compare") === "1" || (_hp.get("compare") !== "0" && Boolean(_initCompareViewA || _initCompareViewB));
    const _initCompareA = _hp.get("compareA") && SPEC.environments?.[_hp.get("compareA")] ? _hp.get("compareA") : ENV_KEYS[0];
    const _initCompareB = _hp.get("compareB") && SPEC.environments?.[_hp.get("compareB")] ? _hp.get("compareB") : ENV_KEYS[ENV_KEYS.length - 1];
    const _initViewObj = getView(SPEC, _initView || _initEnv);
    const _initSelectedNode = _initView
      ? (_initViewObj?.nodes?.find((n) => !n.external)?.id || _initViewObj?.nodes?.[0]?.id || null)
      : (SPEC.defaultNode && (SPEC.environments?.[_initEnv]?.nodes || []).some((n) => n.id === SPEC.defaultNode)
        ? SPEC.defaultNode
        : (SPEC.environments?.[_initEnv]?.nodes?.[0]?.id || null));
    const _rawBlast = _hp.get("blast");
    const _initBlastValid = Boolean(_rawBlast && (_initViewObj?.nodes || []).some((n) => n.id === _rawBlast));
    const _initBlastMode = _initBlastValid && !_initCompareMode;
    const _initBlastNodeId = _initBlastMode ? _rawBlast : null;

    const state = {
      tab: _initTab,
      env: _initEnv,
      activeViewId: _initView,
      selectedNode: _initBlastNodeId || _initSelectedNode,
      blastMode: _initBlastMode,
      blastNodeId: _initBlastNodeId,
      flow: _initFlow,
      activeFlowStep: _initStep,
      labelMode: "all",
      zoom: 1,
      compareMode: _initCompareMode,
      compareA: _initCompareA,
      compareB: _initCompareB,
      compareViewA: _initCompareViewA,
      compareViewB: _initCompareViewB,
      compareNodeId: (_initCompareViewB && SPEC.views?.[_initCompareViewB]?.parentNodeId) || (_initCompareViewA && SPEC.views?.[_initCompareViewA]?.parentNodeId) || null,
      compareLayout: _hp.get("layout") || "flip",
      compareFlipSide: _hp.get("side") || "B",
      compareFocusDelta: _hp.get("focus") === "1",
      sevFilter: "all",
      repoFilter: "all",
      ownerFilter: "all",
      searchQuery: "",
      findingsPage: 0,
      checklistPage: 0,
      buildOptions: _initBlastNodeId ? { focus: _initBlastNodeId } : {},
      checklistState: loadChecklistState(),
      cap: { ...(CM.current || {}), tier: CM.current?.tier || CM.tiers[0]?.id },
      cost: {},
    };
    applyCostScenario();

    function reloadSpec(nextSpec) {
      if (nextSpec.assessmentPlan) validatePlan(nextSpec, nextSpec.assessmentPlan);
      SOURCE_SPEC = nextSpec;
      SPEC = assessmentView(nextSpec);
      LOCALE = getLocale(SPEC);
      T = UI_I18N[LOCALE] || UI_I18N.en;
      ENV_KEYS = Object.keys(SPEC.environments || {});
      CM = normalizeCapacityModel(SPEC);
      COST_M = SPEC.costModel || {};
      IS_FORMULA_COST = COST_M.mode === "formula" || (Array.isArray(COST_M.lineItems) && COST_M.lineItems.length > 0);
      state.env = SPEC.defaultEnv && SPEC.environments?.[SPEC.defaultEnv] ? SPEC.defaultEnv : ENV_KEYS[0];
      state.activeViewId = null;
      state.selectedNode = SPEC.defaultNode || (SPEC.environments?.[state.env]?.nodes?.[0]?.id || null);
      state.blastMode = false;
      state.blastNodeId = null;
      state.compareA = ENV_KEYS[0];
      state.compareB = ENV_KEYS[ENV_KEYS.length - 1];
      state.compareViewA = null;
      state.compareViewB = null;
      state.compareNodeId = null;
      state.compareMode = false;
      state.flow = "all";
      state.activeFlowStep = 0;
      state.zoom = 1;
      state.sevFilter = "all";
      state.repoFilter = state.ownerFilter = "all";
      state.searchQuery = "";
      state.findingsPage = 0;
      state.checklistPage = 0;
      state.buildOptions = {};
      state.checklistState = loadChecklistState();
      state.cap = { ...(CM.current || {}), tier: CM.current?.tier || CM.tiers[0]?.id };
      applyCostScenario();
      document.documentElement.lang = LOCALE;
      render();
    }

    function linkedCounts() {
      return COST_M.linkInstanceCounts === true && !IS_FORMULA_COST && CM.kind === "connection-pool";
    }

    function applyCostScenario(scenario) {
      const res = estimateCost(SPEC, { scenario });
      state.cost = { ...res.inputs, scenario: res.scenario, tier: res.tier };
      if (res.tier) state.cap.tier = res.tier;
      if (linkedCounts()) {
        if (Number.isSafeInteger(state.cost.apiInstances)) state.cap.maxInstances = state.cost.apiInstances;
        if (Number.isSafeInteger(state.cost.workerInstances)) state.cap.workerInstances = state.cost.workerInstances;
      }
      const preset = COST_M.scenarios?.find(s => s.id === res.scenario);
      if (preset && !IS_FORMULA_COST) {
        for (const [from, to] of [["api", "apiPool"], ["worker", "workerPool"], ["job", "jobPool"]]) {
          if (preset[from] !== undefined) state.cap[to] = Number(preset[from]);
        }
      }
    }

    function esc(s) {
      return String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function showToast(msg) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.classList.add("show");
      clearTimeout(el._t);
      el._t = setTimeout(() => el.classList.remove("show"), 2200);
    }

    function copyText(txt, msg) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(() => showToast(msg || T.copied)).catch(() => fallbackCopy(txt, msg));
      } else {
        fallbackCopy(txt, msg);
      }
    }

    function fallbackCopy(txt, msg) {
      const ta = document.createElement("textarea");
      ta.value = txt;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch {}
      document.body.removeChild(ta);
      showToast(msg || T.copied);
    }

    function downloadFile(filename, content, mime) {
      const blob = new Blob([content], { type: mime || "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 500);
      showToast(T.downloaded + ": " + filename);
    }

    function runBlastRadius(viewKey, nodeId) {
      return computeBlastRadius(SPEC, viewKey, nodeId);
    }

    function toggleBlastMode(targetNodeId) {
      const activeView = getView(SPEC, state.activeViewId || state.env);
      const nodes = activeView?.nodes || [];
      if (targetNodeId && nodes.some((n) => n.id === targetNodeId)) {
        if (!state.activeViewId) state.buildOptions = { focus: targetNodeId };
        state.blastMode = true;
        state.blastNodeId = targetNodeId;
        state.selectedNode = targetNodeId;
        state.compareMode = false;
        render();
        return;
      }
      if (state.blastMode) {
        state.blastMode = false;
        render();
        return;
      }
      const overview = buildPage();
      const pick = overview ? overview.focus.node?.id
        : (state.selectedNode && nodes.some((n) => n.id === state.selectedNode))
        ? state.selectedNode
        : (nodes[0]?.id || null);
      if (!pick) return;
      if (overview) state.buildOptions.focus = pick;
      state.blastMode = true;
      state.blastNodeId = pick;
      state.selectedNode = pick;
      render();
    }

    // ===== 100% Offline Publication-Ready SVG & 2x Retina PNG Exporter =====
    const EXPORT_THEME_FALLBACKS = {
      dark: {
        "--background": "#09090b", "--content": "#0c0c0f", "--card": "#111114", "--card-elevated": "#18181c",
        "--sidebar": "#141418", "--surface-2": "#19191f", "--muted": "#1c1c22", "--border": "#24242c",
        "--border-subtle": "#1b1b22", "--foreground": "#f4f4f5", "--secondary-fg": "#cbd5e1", "--muted-foreground": "#8e8e9a",
        "--primary": "#5b8def", "--primary-fg": "#dce8ff", "--success": "#2ea043", "--success-fg": "#7ee787",
        "--warning": "#d29922", "--warning-fg": "#e3b341", "--error": "#e5534b", "--error-fg": "#ff9492",
        "--diff-add": "#2ea043", "--diff-add-bg": "rgba(46, 160, 67, 0.12)",
        "--diff-del": "#e5534b", "--diff-del-bg": "rgba(229, 83, 75, 0.12)",
        "--diff-mod": "#5b8def", "--diff-mod-bg": "rgba(91, 141, 239, 0.12)",
        "--svg-dot": "rgba(255, 255, 255, 0.07)", "--svg-node-bg": "#141418", "--svg-node-top": "#17171c",
        "--svg-node-bot": "#121216", "--svg-ext-bg": "#0e0e12", "--svg-node-border": "#2c2c36",
        "--svg-chip-bg": "#1b1b22", "--svg-pill-bg": "#111115", "--svg-zone-fill": "rgba(255, 255, 255, 0.014)",
        "--svg-zone-stroke": "rgba(255, 255, 255, 0.11)", "--svg-edge": "#636372", "--svg-title": "#f4f4f5", "--svg-sub": "#8e8e9a",
        "--font-sans": "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        "--font-mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
      },
      light: {
        "--background": "#f8f8fa", "--content": "#f3f4f6", "--card": "#ffffff", "--card-elevated": "#ffffff",
        "--sidebar": "#f4f4f6", "--surface-2": "#f1f1f5", "--muted": "#ebebf0", "--border": "#e2e2e8",
        "--border-subtle": "#ededf2", "--foreground": "#111115", "--secondary-fg": "#27272a", "--muted-foreground": "#60606c",
        "--primary": "#2563eb", "--primary-fg": "#1d4ed8", "--success": "#1a7f37", "--success-fg": "#116329",
        "--warning": "#9a6700", "--warning-fg": "#7d4e00", "--error": "#cf222e", "--error-fg": "#a40e26",
        "--diff-add": "#1a7f37", "--diff-add-bg": "rgba(26, 127, 55, 0.09)",
        "--diff-del": "#cf222e", "--diff-del-bg": "rgba(207, 34, 46, 0.09)",
        "--diff-mod": "#2563eb", "--diff-mod-bg": "rgba(37, 99, 235, 0.09)",
        "--svg-dot": "rgba(17, 17, 21, 0.08)", "--svg-node-bg": "#ffffff", "--svg-node-top": "#ffffff",
        "--svg-node-bot": "#fafafa", "--svg-ext-bg": "#f5f5f8", "--svg-node-border": "#d4d4dc",
        "--svg-chip-bg": "#f4f4f7", "--svg-pill-bg": "#ffffff", "--svg-zone-fill": "rgba(17, 17, 21, 0.018)",
        "--svg-zone-stroke": "rgba(17, 17, 21, 0.15)", "--svg-edge": "#80808e", "--svg-title": "#111115", "--svg-sub": "#60606c",
        "--font-sans": "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        "--font-mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
      },
    };

    function parseCssColorRgba(raw) {
      const s = String(raw || "").trim().toLowerCase();
      if (!s || s === "transparent") return [0, 0, 0, 0];
      if (s.startsWith("#")) {
        const hex = s.slice(1);
        if (hex.length === 3) {
          return [parseInt(hex[0] + hex[0], 16), parseInt(hex[1] + hex[1], 16), parseInt(hex[2] + hex[2], 16), 1];
        }
        if (hex.length === 6) {
          return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 1];
        }
        if (hex.length === 8) {
          return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), parseInt(hex.slice(6, 8), 16) / 255];
        }
      }
      const m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
      if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
      return null;
    }

    function resolveSvgCssValues(svgStr) {
      const cs = typeof getComputedStyle === "function" ? getComputedStyle(document.documentElement) : null;
      const fb = EXPORT_THEME_FALLBACKS[currentTheme] || EXPORT_THEME_FALLBACKS.dark;
      const readVar = (name, fallback) => {
        const live = cs && typeof cs.getPropertyValue === "function" ? String(cs.getPropertyValue(name) || "").trim() : "";
        const val = live || fb[name] || (fallback ? String(fallback).trim() : "");
        return val.replace(/"/g, "'");
      };
      let out = String(svgStr || "");
      for (let pass = 0; pass < 4 && out.includes("var(--"); pass++) {
        out = out.replace(/var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)/g, (_, name, fallback) => readVar(name, fallback));
      }
      // Resolve color-mix(in srgb, c1 pct%, c2) into concrete hex/rgba for Figma/Preview/Canvas compatibility
      out = out.replace(/color-mix\(\s*in\s+srgb\s*,\s*([^,]+?)\s+([\d.]+)%\s*,\s*([^)]+?)\s*\)/gi, (full, c1Raw, pctRaw, c2Raw) => {
        const a = parseCssColorRgba(c1Raw);
        const b = parseCssColorRgba(c2Raw);
        const p = Math.max(0, Math.min(100, Number(pctRaw))) / 100;
        if (!a || !b) return full;
        if (b[3] === 0) {
          return "rgba(" + Math.round(a[0]) + ", " + Math.round(a[1]) + ", " + Math.round(a[2]) + ", " + Number((a[3] * p).toFixed(3)) + ")";
        }
        const w1 = p;
        const w2 = 1 - p;
        const alpha = a[3] * w1 + b[3] * w2;
        if (alpha <= 0.001) return "transparent";
        const r = Math.round((a[0] * a[3] * w1 + b[0] * b[3] * w2) / alpha);
        const g = Math.round((a[1] * a[3] * w1 + b[1] * b[3] * w2) / alpha);
        const bl = Math.round((a[2] * a[3] * w1 + b[2] * b[3] * w2) / alpha);
        if (alpha >= 0.999) {
          return "#" + [r, g, bl].map((x) => Math.max(0, Math.min(255, x)).toString(16).padStart(2, "0")).join("");
        }
        return "rgba(" + r + ", " + g + ", " + bl + ", " + Number(alpha.toFixed(3)) + ")";
      });
      return out;
    }

    function exportSlug(s) {
      return String(s || "view").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "view";
    }

    function parseSvgViewBox(svgEl) {
      const raw = String(svgEl.getAttribute("viewBox") || "0 0 1200 600").trim().split(/[\s,]+/).map(Number);
      if (raw.length === 4 && raw.every((x) => Number.isFinite(x)) && raw[2] > 0 && raw[3] > 0) return raw;
      return [0, 0, 1200, 600];
    }

    function serializeCleanSvgInner(svgEl) {
      const clone = svgEl.cloneNode(true);
      clone.removeAttribute("style");
      if (clone.classList) clone.classList.remove("has-hover");
      if (clone.querySelectorAll) {
        clone.querySelectorAll(".is-hot").forEach((n) => n.classList && n.classList.remove("is-hot"));
      }
      if (typeof XMLSerializer === "function" && clone.childNodes && clone.childNodes.length) {
        const ser = new XMLSerializer();
        return Array.from(clone.childNodes).map((c) => ser.serializeToString(c)).join("");
      }
      return clone.innerHTML || "";
    }

    function buildStandaloneTopologySvg() {
      const svgs = Array.from(document.querySelectorAll(".canvas-svg"));
      if (!svgs.length) {
        showToast(T.exportSvgEmpty);
        return null;
      }
      const projectId = exportSlug(SPEC.project?.id || SPEC.project?.name || "infra");
      const projectName = SPEC.project?.name || "Infra Studio";
      const inlineStyle = "<style>" +
        "text { font-family: var(--font-sans); }" +
        ".edge-flow { stroke-dasharray: 5 5; }" +
        ".edge-label-hover-only { opacity: 0; }" +
        ".node-group.is-dimmed { opacity: 0.35; }" +
        ".node-group.is-step-dimmed { opacity: 0.58; }" +
        ".node-group.is-blast-dimmed { opacity: 0.34; }" +
        ".edge-group.is-dimmed { opacity: 0.35; }" +
        ".edge-group.is-blast-dimmed { opacity: 0.2; }" +
      "</style>";

      let W = 0;
      let H = 0;
      let innerContent = "";
      let watermarkTitle = "";
      let viewSlug = "";

      if (state.compareMode && svgs.length >= 2) {
        const cmp = buildComparePayload();
        const [vxA, vyA, vwA, vhA] = parseSvgViewBox(svgs[0]);
        const [vxB, vyB, vwB, vhB] = parseSvgViewBox(svgs[1]);
        const padX = 28, padTop = 24, hdrH = 38, gap = 24, footerH = 34, padBot = 12;
        const panelH = Math.max(vhA, vhB);
        W = Math.ceil(padX * 2 + vwA + gap + vwB);
        H = Math.ceil(padTop + hdrH + panelH + footerH + padBot);
        const ax = padX;
        const bx = padX + vwA + gap;
        const panelY = padTop;
        const drawPanelFrame = (x, w, pill, title) =>
          '<g>' +
            '<rect x="' + x + '" y="' + panelY + '" width="' + w + '" height="' + (hdrH + panelH) + '" rx="10" fill="none" stroke="var(--border)" stroke-width="1"/>' +
            '<rect x="' + x + '" y="' + panelY + '" width="' + w + '" height="' + hdrH + '" rx="10" fill="var(--card)" stroke="var(--border)" stroke-width="1"/>' +
            '<rect x="' + (x + 12) + '" y="' + (panelY + 9) + '" width="20" height="20" rx="5" fill="var(--surface-2)" stroke="var(--border)" stroke-width="1"/>' +
            '<text x="' + (x + 22) + '" y="' + (panelY + 23) + '" text-anchor="middle" fill="var(--secondary-fg)" font-family="var(--font-mono)" font-size="11" font-weight="700">' + esc(pill) + '</text>' +
            '<text x="' + (x + 40) + '" y="' + (panelY + 23.5) + '" fill="var(--foreground)" font-size="12.5" font-weight="700">' + esc(title) + '</text>' +
          '</g>';
        innerContent =
          drawPanelFrame(ax, vwA, "A", cmp.fromName) +
          drawPanelFrame(bx, vwB, "B", cmp.toName) +
          '<svg x="' + ax + '" y="' + (panelY + hdrH) + '" width="' + vwA + '" height="' + vhA + '" viewBox="' + vxA + ' ' + vyA + ' ' + vwA + ' ' + vhA + '">' + serializeCleanSvgInner(svgs[0]) + '</svg>' +
          '<svg x="' + bx + '" y="' + (panelY + hdrH) + '" width="' + vwB + '" height="' + vhB + '" viewBox="' + vxB + ' ' + vyB + ' ' + vwB + ' ' + vhB + '">' + serializeCleanSvgInner(svgs[1]) + '</svg>';
        watermarkTitle = cmp.fromName + " ⇄ " + cmp.toName;
        viewSlug = cmp.fromSlug + "-vs-" + cmp.toSlug;
      } else {
        const [vx, vy, vw, vh] = parseSvgViewBox(svgs[0]);
        const padX = 28, padTop = 26, footerH = 34, padBot = 12;
        W = Math.ceil(vw + padX * 2);
        H = Math.ceil(vh + padTop + footerH + padBot);
        innerContent = '<svg x="' + padX + '" y="' + padTop + '" width="' + vw + '" height="' + vh + '" viewBox="' + vx + ' ' + vy + ' ' + vw + ' ' + vh + '">' + serializeCleanSvgInner(svgs[0]) + '</svg>';
        if (state.compareMode) {
          const cmp = buildComparePayload();
          const showA = state.compareFlipSide === "A";
          watermarkTitle = (showA ? "A · " + cmp.fromName : "B · " + cmp.toName);
          viewSlug = showA ? cmp.fromSlug : cmp.toSlug;
        } else {
          const vKey = state.activeViewId || state.env;
          const vObj = getView(SPEC, vKey) || {};
          watermarkTitle = vObj.title || vObj.name || vKey;
          if (state.blastMode && state.blastNodeId) {
            const oNode = (vObj.nodes || []).find((n) => n.id === state.blastNodeId);
            watermarkTitle += " · " + T.blastRadius + ": " + (oNode ? oNode.label : state.blastNodeId);
          }
          viewSlug = vKey;
        }
      }

      const footY = H - 16;
      const watermark = projectName + " · " + watermarkTitle + " · infra-lens";
      const rawSvg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' +
          inlineStyle +
          '<defs><pattern id="export-dot-grid" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1" fill="var(--svg-dot)"/></pattern></defs>' +
          '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="var(--content)"/>' +
          '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="url(#export-dot-grid)"/>' +
          innerContent +
          '<line x1="28" y1="' + (H - 36) + '" x2="' + (W - 28) + '" y2="' + (H - 36) + '" stroke="var(--border)" stroke-width="1" opacity="0.7"/>' +
          '<text x="28" y="' + footY + '" fill="var(--muted-foreground)" font-family="var(--font-mono)" font-size="10.5" font-weight="600">' + esc(watermark) + '</text>' +
        '</svg>';

      const svgString = resolveSvgCssValues(rawSvg);
      const filenameBase = projectId + "-" + exportSlug(viewSlug) + "-" + currentTheme;
      return { svgString, width: W, height: H, filenameBase };
    }

    function exportTopologySvgFile() {
      const built = buildStandaloneTopologySvg();
      if (!built) return null;
      downloadFile(built.filenameBase + ".svg", built.svgString, "image/svg+xml;charset=utf-8");
      return built;
    }

    function exportTopologyPngFile() {
      const built = buildStandaloneTopologySvg();
      if (!built) return null;
      const scale = 2;
      const svgBlob = new Blob([built.svgString], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(built.width * scale);
          canvas.height = Math.round(built.height * scale);
          const ctx = canvas.getContext("2d");
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0, built.width, built.height);
          URL.revokeObjectURL(url);
          const pngName = built.filenameBase + ".png";
          if (typeof canvas.toBlob === "function") {
            canvas.toBlob((pngBlob) => {
              if (!pngBlob) { showToast(T.exportPngError); return; }
              const pUrl = URL.createObjectURL(pngBlob);
              const a = document.createElement("a");
              a.href = pUrl;
              a.download = pngName;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              setTimeout(() => URL.revokeObjectURL(pUrl), 500);
              showToast(T.downloaded + ": " + pngName);
            }, "image/png");
          } else {
            const a = document.createElement("a");
            a.href = canvas.toDataURL("image/png");
            a.download = pngName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            showToast(T.downloaded + ": " + pngName);
          }
        } catch {
          URL.revokeObjectURL(url);
          showToast(T.exportPngError);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        showToast(T.exportPngError);
      };
      img.src = url;
      return built;
    }

    // Complete offline Markdown -> HTML renderer (supports GFM tables, fenced code blocks, lists, headings, blockquotes)
    function miniMdToHtml(md) {
      const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
      const out = [];
      let inCode = false;
      let codeBuf = [];
      let listMode = null; // "ul" | "ol"
      let tableBuf = [];

      const inlineFmt = (s) => {
        let h = esc(s);
        const bt = String.fromCharCode(96);
        h = h.replace(new RegExp(bt + "([^" + bt + "]+)" + bt, "g"), "<code>$1</code>");
        h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
        h = h.replace(/\*([^*]+)\*/g, "<em>$1</em>");
        return h;
      };

      const flushList = () => {
        if (listMode) { out.push("</" + listMode + ">"); listMode = null; }
      };

      const flushTable = () => {
        if (tableBuf.length < 2) {
          for (const raw of tableBuf) out.push("<p>" + inlineFmt(raw) + "</p>");
          tableBuf = [];
          return;
        }
        const parseCells = (row) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
        const headers = parseCells(tableBuf[0]);
        const bodyRows = tableBuf.slice(2).map(parseCells);
        out.push('<div class="table-wrap"><table><thead><tr>' + headers.map((c) => "<th>" + inlineFmt(c) + "</th>").join("") + "</tr></thead><tbody>");
        for (const r of bodyRows) {
          out.push("<tr>" + r.map((c) => "<td>" + inlineFmt(c) + "</td>").join("") + "</tr>");
        }
        out.push("</tbody></table></div>");
        tableBuf = [];
      };

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const fence = String.fromCharCode(96).repeat(3);
        if (line.trim().startsWith(fence)) {
          flushList();
          flushTable();
          if (!inCode) { inCode = true; codeBuf = []; }
          else { out.push("<pre><code>" + esc(codeBuf.join("\n")) + "</code></pre>"); inCode = false; }
          continue;
        }
        if (inCode) { codeBuf.push(line); continue; }

        if (/^\s*\|.+\|\s*$/.test(line)) {
          flushList();
          tableBuf.push(line);
          continue;
        } else if (tableBuf.length) {
          flushTable();
        }

        const trim = line.trim();
        if (!trim) { flushList(); continue; }
        if (trim.startsWith("### ")) { flushList(); out.push("<h3>" + inlineFmt(trim.slice(4)) + "</h3>"); continue; }
        if (trim.startsWith("## ")) { flushList(); out.push("<h2>" + inlineFmt(trim.slice(3)) + "</h2>"); continue; }
        if (trim.startsWith("# ")) { flushList(); out.push("<h1>" + inlineFmt(trim.slice(2)) + "</h1>"); continue; }
        if (trim.startsWith("> ")) { flushList(); out.push("<blockquote>" + inlineFmt(trim.slice(2)) + "</blockquote>"); continue; }

        const ulMatch = trim.match(/^[-*]\s+(.+)$/);
        if (ulMatch) {
          if (listMode !== "ul") { flushList(); listMode = "ul"; out.push("<ul>"); }
          out.push("<li>" + inlineFmt(ulMatch[1]) + "</li>");
          continue;
        }
        const olMatch = trim.match(/^\d+\.\s+(.+)$/);
        if (olMatch) {
          if (listMode !== "ol") { flushList(); listMode = "ol"; out.push("<ol>"); }
          out.push("<li>" + inlineFmt(olMatch[1]) + "</li>");
          continue;
        }
        flushList();
        out.push("<p>" + inlineFmt(trim) + "</p>");
      }
      if (inCode) out.push("<pre><code>" + esc(codeBuf.join("\n")) + "</code></pre>");
      flushList();
      flushTable();
      return out.join("\n");
    }

    function statusColor(s) {
      return s === "critical" ? "var(--error)" : s === "warn" ? "var(--warning)" : "var(--success)";
    }

    function buildRoundedPath(pts, radius = 12) {
      if (!pts || pts.length < 2) return "";
      if (pts.length === 2) return "M " + pts[0][0] + " " + pts[0][1] + " L " + pts[1][0] + " " + pts[1][1];
      let d = "M " + pts[0][0] + " " + pts[0][1];
      for (let i = 1; i < pts.length - 1; i++) {
        const prev = pts[i - 1], curr = pts[i], next = pts[i + 1];
        const dx1 = curr[0] - prev[0], dy1 = curr[1] - prev[1];
        const dx2 = next[0] - curr[0], dy2 = next[1] - curr[1];
        const len1 = Math.hypot(dx1, dy1), len2 = Math.hypot(dx2, dy2);
        const r = Math.min(radius, len1 / 2, len2 / 2);
        if (r < 1) {
          d += " L " + curr[0] + " " + curr[1];
          continue;
        }
        const x1 = curr[0] - (dx1 / len1) * r;
        const y1 = curr[1] - (dy1 / len1) * r;
        const x2 = curr[0] + (dx2 / len2) * r;
        const y2 = curr[1] + (dy2 / len2) * r;
        d += " L " + x1.toFixed(1) + " " + y1.toFixed(1) + " Q " + curr[0] + " " + curr[1] + " " + x2.toFixed(1) + " " + y2.toFixed(1);
      }
      const last = pts[pts.length - 1];
      return d + " L " + last[0] + " " + last[1];
    }

    function nodeCategoryIcon(n, x, y, color) {
      const primary = ((n.id || "") + " " + (n.label || "")).toLowerCase();
      const hay = (primary + " " + (n.sub || "") + " " + (n.role || "")).toLowerCase();
      const isCompute = /\b(api|server|backend|service|app|compute|lambda|function)\b/.test(primary);
      let p = '<rect x="2" y="3" width="10" height="4" rx="1"/><rect x="2" y="8" width="10" height="4" rx="1"/>'; // compute/server
      if (/pg|sql|db|postgres|mysql|dynamo|mongo|database/.test(primary) || (!isCompute && /pg|sql|db|postgres|mysql|dynamo|mongo|data|storage/.test(hay) && !/cdn|bucket/.test(hay))) {
        p = '<ellipse cx="7" cy="3.5" rx="4.5" ry="1.8"/><path d="M2.5 3.5v7c0 1 2 1.8 4.5 1.8s4.5-.8 4.5-1.8v-7"/><path d="M2.5 7c0 1 2 1.8 4.5 1.8s4.5-.8 4.5-1.8"/>';
      } else if (/queue|valkey|redis|sqs|kafka|bus|rabbit|bull|cache/.test(primary) || (!isCompute && /queue|valkey|redis|sqs|kafka|bus|rabbit|bull/.test(hay))) {
        p = '<polygon points="7,1.8 12.5,4.8 7,7.8 1.5,4.8"/><polyline points="1.5,8.2 7,11.2 12.5,8.2"/>';
      } else if (/kms|secret|iam|vault|key|otel/.test(primary) || (!isCompute && /kms|secret|iam|vault/.test(hay))) {
        p = '<circle cx="5" cy="7.5" r="2.5"/><path d="M7.3 7.5H12.5v2M10.5 7.5v1.6"/>';
      } else if (/alb|waf|proxy|nginx|envoy|traefik|edge|armor|tunnel|gateway/.test(primary) || (!isCompute && /alb|waf|proxy|nginx|envoy|traefik|edge|armor|tunnel|gateway/.test(hay))) {
        p = '<path d="M7 1.5l4.8 2v3.6c0 3-2 4.8-4.8 5.8-2.8-1-4.8-2.8-4.8-5.8V3.5z"/>';
      } else if (/browser|spa|web|cdn|client|frontend|telegram|external|storage/.test(primary) || (!isCompute && /browser|spa|web|cdn|client|frontend|telegram|external/.test(hay))) {
        p = '<circle cx="7" cy="7" r="5.2"/><path d="M1.8 7h10.4M7 1.8c1.6 1.5 2.4 3.3 2.4 5.2S8.6 10.7 7 12.2M7 1.8C5.4 3.3 4.6 5.1 4.6 7s.8 3.7 2.4 5.2"/>';
      } else if (/worker|job|migrate|ci|github|terraform|async/.test(primary) || (!isCompute && /worker|job|migrate|ci|github|terraform/.test(hay))) {
        p = '<polyline points="2.5,4.5 5.5,7 2.5,9.5"/><line x1="6.8" y1="9.5" x2="11.5" y2="9.5"/>';
      }
      return '<g transform="translate(' + x + ',' + y + ')" fill="none" stroke="' + color + '" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" opacity="0.9">' + p + '</g>';
    }

    function computeTightViewBox(env, pad = 12) {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const expand = (x, y) => {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      };
      for (const z of env.zones || []) { expand(z.x, z.y); expand(z.x + z.w, z.y + z.h); }
      for (const n of env.nodes || []) { expand(n.x, n.y); expand(n.x + n.w, n.y + n.h); }
      for (const e of env.edges || []) {
        for (const p of e.pts || []) expand(p[0], p[1]);
      }
      if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX <= minX || maxY <= minY) {
        return env.viewBox || "0 0 1200 600";
      }
      const x = Math.round(minX - pad);
      const y = Math.round(minY - pad);
      const w = Math.round((maxX - minX) + pad * 2);
      const h = Math.round((maxY - minY) + pad * 2);
      return x + " " + y + " " + w + " " + h;
    }

    function renderTopologySvg(envKey, opts = {}) {
      const env = opts.diagram || getView(SPEC, envKey);
      if (!env) return "";
      const vb = opts.tightViewBox ? computeTightViewBox(env, 12) : (env.viewBox || "0 0 1200 600");
      const nodes = env.nodes || [];
      const edges = env.edges || [];
      const nodeMap = new Map(nodes.map((n) => [n.id, n]));
      const activeFlow = opts.flow || "all";
      const selectedId = opts.selectedNode || null;
      const isCompare = Boolean(opts.isCompare);
      const focusDelta = Boolean(opts.focusDelta);
      const diffTags = opts.diffTags || {}; // nodeId -> "NEW" | "REMOVED" | "CHANGED"
      const diffEdgeTags = opts.diffEdgeTags || {}; // "from->to" -> "NEW" | "REMOVED" | "CHANGED"
      const internalDiffs = opts.internalDiffs || null;
      const flowWalkthrough = !isCompare && opts.flowWalkthrough && opts.flowWalkthrough.found ? opts.flowWalkthrough : null;
      const activeFlowStep = Number(opts.activeFlowStep || 0);
      const blast = !isCompare && opts.blastResult && opts.blastResult.found ? opts.blastResult : null;
      const blastOriginId = blast && blast.origin ? blast.origin.id : null;
      const blastDirectSet = blast ? new Set((blast.directImpacted || []).map((x) => x.id)) : null;
      const blastTransMap = blast ? new Map((blast.transitiveImpacted || []).map((x) => [x.id, x])) : null;
      const blastEdgeSet = blast ? new Set(blast.impactedEdgeKeys || []) : null;
      const blastImpactedSet = blast ? new Set(blast.impactedNodeIds || []) : null;
      const stepsByEdge = new Map();
      let activeStepInView = null;
      if (flowWalkthrough) {
        for (const st of flowWalkthrough.steps || []) {
          if (st.viewId !== envKey) continue;
          const ek = st.from + "->" + st.to;
          if (!stepsByEdge.has(ek)) stepsByEdge.set(ek, []);
          stepsByEdge.get(ek).push(st);
          if (activeFlowStep > 0 && st.step === activeFlowStep) activeStepInView = st;
        }
      }
      const uid = opts.uid || envKey;

      const defs = [
        '<defs>',
        '<linearGradient id="node-grad-' + uid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--svg-node-top)"/><stop offset="100%" stop-color="var(--svg-node-bot)"/></linearGradient>',
        '<filter id="node-shadow-' + uid + '" x="-10%" y="-10%" width="120%" height="128%"><feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="#000000" flood-opacity="0.16"/></filter>',
        '<marker id="arr-def-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--svg-edge)"/></marker>',
        '<marker id="arr-ok-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--success)"/></marker>',
        '<marker id="arr-warn-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--warning)"/></marker>',
        '<marker id="arr-crit-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--error)"/></marker>',
        '<marker id="arr-pri-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--primary)"/></marker>',
        '<marker id="arr-add-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--diff-add)"/></marker>',
        '<marker id="arr-del-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--diff-del)"/></marker>',
        '<marker id="arr-mod-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="var(--diff-mod)"/></marker>',
        '</defs>',
      ].join("");

      const zonesSvg = (env.zones || []).map((z) => {
        const zLblW = Math.min(z.w - 20, Math.max(76, (z.label || "").length * 6.5 + 18));
        return '<g><rect x="' + z.x + '" y="' + z.y + '" width="' + z.w + '" height="' + z.h + '" rx="12" fill="var(--svg-zone-fill)" stroke="var(--svg-zone-stroke)" stroke-dasharray="4 4"/>' +
          '<rect x="' + (z.x + 10) + '" y="' + (z.y + 8) + '" width="' + zLblW + '" height="18" rx="5" fill="var(--svg-pill-bg)" stroke="var(--svg-zone-stroke)" stroke-width="0.8"/>' +
          '<text x="' + (z.x + 19) + '" y="' + (z.y + 20) + '" fill="var(--svg-sub)" font-size="9.2" font-weight="700" letter-spacing="0.08em">' + esc(z.label) + '</text></g>';
      }).join("");

      const edgesSvg = edges.map((e) => {
        const a = nodeMap.get(e.from);
        const b = nodeMap.get(e.to);
        if (!a || !b) return "";
        const ek = e.from + "->" + e.to;
        const edt = isCompare ? diffEdgeTags[ek] : null;
        const edgeSteps = stepsByEdge.get(ek) || [];
        const hasEdgeStep = edgeSteps.length > 0;
        const isStepFocusedEdge = Boolean(activeStepInView && activeStepInView.from === e.from && activeStepInView.to === e.to);
        const matchFlow = activeFlow === "all" || (e.flows || []).includes(activeFlow) || hasEdgeStep;
        const isDimmed = isCompare && focusDelta && !edt;
        const isStepDimmed = Boolean(!blast && activeStepInView && !isStepFocusedEdge);
        const isBlastEdge = Boolean(blast && blastEdgeSet.has(ek));
        const isBlastHop1Edge = Boolean(isBlastEdge && (e.from === blastOriginId || e.to === blastOriginId));
        const isBlastDimmed = Boolean(blast && !isBlastEdge);
        let baseOpacity = !matchFlow ? 0.14 : (isDimmed ? 0.35 : 0.94);
        if (blast) {
          baseOpacity = isBlastHop1Edge ? 1 : (isBlastEdge ? 0.96 : 0.2);
        } else if (activeStepInView) {
          baseOpacity = isStepFocusedEdge ? 1 : (hasEdgeStep ? 0.55 : 0.28);
        } else if (flowWalkthrough) {
          baseOpacity = hasEdgeStep ? 0.98 : (matchFlow ? 0.55 : 0.14);
        }
        const tone = e.tone || "default";

        let stroke = "var(--svg-edge)";
        let marker = "arr-def";
        let dashAttr = e.dashed ? 'class="edge-flow"' : "";
        let strokeW = (matchFlow && activeFlow !== "all") ? 2.1 : 1.65;

        if (isCompare) {
          if (edt === "NEW") {
            stroke = "var(--diff-add)"; marker = "arr-add"; strokeW = 1.95;
          } else if (edt === "REMOVED") {
            stroke = "var(--diff-del)"; marker = "arr-del"; strokeW = 1.8; dashAttr = 'stroke-dasharray="5 4"';
          } else if (edt === "CHANGED") {
            stroke = "var(--diff-mod)"; marker = "arr-mod"; strokeW = 1.95;
          } else {
            stroke = "var(--svg-edge)"; marker = "arr-def"; strokeW = 1.5;
          }
        } else if (blast) {
          if (isBlastHop1Edge) {
            stroke = "var(--error)"; marker = "arr-crit"; strokeW = 2.25; dashAttr = 'class="edge-flow"';
          } else if (isBlastEdge) {
            stroke = "var(--warning)"; marker = "arr-warn"; strokeW = 1.95; dashAttr = 'class="edge-flow"';
          } else {
            stroke = "var(--svg-edge)"; marker = "arr-def"; strokeW = 1.4;
          }
        } else if (isStepFocusedEdge) {
          stroke = "var(--primary)"; marker = "arr-pri"; strokeW = 2.4;
        } else if (flowWalkthrough && hasEdgeStep) {
          if (tone === "critical" || tone === "error") { stroke = "var(--error)"; marker = "arr-crit"; }
          else if (tone === "warn") { stroke = "var(--warning)"; marker = "arr-warn"; }
          else { stroke = "var(--primary)"; marker = "arr-pri"; }
          strokeW = 2.05;
        } else {
          if (tone === "critical" || tone === "error") { stroke = "var(--error)"; marker = "arr-crit"; }
          else if (tone === "warn") { stroke = "var(--warning)"; marker = "arr-warn"; }
          else if (tone === "ok") { stroke = "var(--svg-edge)"; marker = "arr-def"; }
          else if (tone === "primary") { stroke = "var(--primary)"; marker = "arr-pri"; }
        }

        let pathD = "";
        let lx = e.lx;
        let ly = e.ly;
        if (Array.isArray(e.pts) && e.pts.length >= 2) {
          pathD = buildRoundedPath(e.pts, 12);
          if (typeof lx !== "number" || typeof ly !== "number") {
            const mid = e.pts[Math.floor(e.pts.length / 2)];
            lx = mid[0]; ly = mid[1] - 10;
          }
        } else {
          const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
          const xm = Math.round((x1 + x2) / 2);
          pathD = buildRoundedPath([[x1, y1], [xm, y1], [xm, y2], [x2, y2]], 12);
          lx = xm; ly = Math.round((y1 + y2) / 2) - 10;
        }

        const isSideCompact = isCompare && opts.compareLayout === "side";
        const hoverOnlyLabel = isSideCompact && !edt;
        const showLabel = e.label && (isCompare ? true : (opts.labelMode !== "compact" || (matchFlow && activeFlow !== "all") || hasEdgeStep || isBlastEdge || tone === "critical" || tone === "warn"));
        const fontSz = isSideCompact ? 9.8 : 10.2;
        const pillH = isSideCompact ? 19 : 20;
        const pillW = e.label ? Math.max(58, e.label.length * (isSideCompact ? 6.1 : 6.4) + 16) : 0;
        const pillBorder = isCompare
          ? (edt ? stroke : "var(--svg-node-border)")
          : (blast
            ? (isBlastEdge ? stroke : "var(--svg-node-border)")
            : (isStepFocusedEdge ? "var(--primary)" : ((tone === "critical" || tone === "error" || tone === "warn") ? stroke : (hasEdgeStep ? "var(--primary)" : "var(--svg-node-border)"))));
        const pillBorderOp = (isStepFocusedEdge || isBlastHop1Edge) ? "0.95" : ((isCompare ? Boolean(edt) : (isBlastEdge || tone === "critical" || tone === "error" || tone === "warn" || hasEdgeStep)) ? "0.62" : "0.9");

        let labelSvg = "";
        if (hasEdgeStep) {
          const primaryStep = edgeSteps.find((s) => s.step === activeFlowStep) || edgeSteps[0];
          const stepNumTxt = edgeSteps.map((s) => s.step).join(",");
          const badgeFill = isStepFocusedEdge ? "var(--primary)" : "var(--surface-2)";
          const badgeStroke = isStepFocusedEdge ? "var(--primary)" : "var(--border)";
          const badgeTxtFill = isStepFocusedEdge ? "#ffffff" : "var(--secondary-fg)";
          const badgeRing = isStepFocusedEdge
            ? '<circle cx="' + (showLabel ? (lx - (pillW + 18) / 2 + 11) : lx) + '" cy="' + ly + '" r="10.5" fill="none" stroke="var(--primary)" stroke-opacity="0.28" stroke-width="2"/>'
            : "";
          if (showLabel) {
            const totalW = pillW + 18;
            const leftX = lx - totalW / 2;
            const cx = leftX + 11;
            const txtX = leftX + 20 + (totalW - 22) / 2;
            labelSvg = '<g class="step-badge-hit" data-action="set-flow-step" data-val="' + primaryStep.step + '">' +
              '<title>Step ' + esc(stepNumTxt) + ': ' + esc(primaryStep.label || e.label) + '</title>' +
              '<rect x="' + leftX + '" y="' + (ly - pillH / 2) + '" width="' + totalW + '" height="' + pillH + '" rx="6" fill="var(--svg-pill-bg)" stroke="' + pillBorder + '" stroke-opacity="' + pillBorderOp + '" stroke-width="' + (isStepFocusedEdge ? '1.3' : '0.95') + '"/>' +
              badgeRing +
              '<circle cx="' + cx + '" cy="' + ly + '" r="7.5" fill="' + badgeFill + '" stroke="' + badgeStroke + '" stroke-width="0.9"/>' +
              '<text x="' + cx + '" y="' + (ly + 3.1) + '" text-anchor="middle" fill="' + badgeTxtFill + '" font-family="var(--font-mono)" font-size="8.6" font-weight="700">' + esc(stepNumTxt) + '</text>' +
              '<text x="' + txtX + '" y="' + (ly + 3.4) + '" text-anchor="middle" fill="var(--svg-title)" font-size="' + fontSz + '" font-weight="600">' + esc(e.label) + '</text>' +
            '</g>';
          } else {
            labelSvg = '<g class="step-badge-hit" data-action="set-flow-step" data-val="' + primaryStep.step + '">' +
              '<title>Step ' + esc(stepNumTxt) + ': ' + esc(primaryStep.label || e.label || "") + '</title>' +
              badgeRing +
              '<circle cx="' + lx + '" cy="' + ly + '" r="8" fill="' + badgeFill + '" stroke="' + badgeStroke + '" stroke-width="1"/>' +
              '<text x="' + lx + '" y="' + (ly + 3.1) + '" text-anchor="middle" fill="' + badgeTxtFill + '" font-family="var(--font-mono)" font-size="9" font-weight="700">' + esc(stepNumTxt) + '</text>' +
            '</g>';
          }
        } else if (showLabel) {
          labelSvg = '<g class="' + (hoverOnlyLabel ? 'edge-label-hover-only' : '') + '"><rect x="' + (lx - pillW / 2) + '" y="' + (ly - pillH / 2) + '" width="' + pillW + '" height="' + pillH + '" rx="5.5" fill="var(--svg-pill-bg)" stroke="' + pillBorder + '" stroke-opacity="' + pillBorderOp + '" stroke-width="0.9"/>' +
            '<text x="' + lx + '" y="' + (ly + 3.4) + '" text-anchor="middle" fill="var(--svg-title)" font-size="' + fontSz + '" font-weight="600">' + esc(e.label) + '</text></g>';
        }

        return '<g class="edge-group' + (isDimmed ? ' is-dimmed' : '') + (isStepDimmed ? ' is-step-dimmed' : '') + (isBlastDimmed ? ' is-blast-dimmed' : '') + '" data-from="' + esc(e.from) + '" data-to="' + esc(e.to) + '" opacity="' + baseOpacity + '">' +
          (e.file ? '<title>' + esc([e.variable || e.kind, e.target, e.buildResolution, e.file, e.source, ...(e.definitions || []), e.sourceCall && "Static source call only; runtime unverified"].filter(Boolean).join(" · ")) + '</title>' : '') +
          '<path d="' + pathD + '" fill="none" stroke="' + stroke + '" stroke-width="' + strokeW + '" ' +
          dashAttr + ' marker-end="url(#' + marker + '-' + uid + ')" stroke-linejoin="round" stroke-linecap="round"/>' +
          labelSvg + '</g>';
      }).join("");

      // Proportional width estimate to avoid truncation while preventing pill overlap
      const estTextW = (str, fs) => {
        let units = 0;
        for (const ch of String(str || "")) {
          units += /[iIl1.,·\s]/.test(ch) ? 0.32 : /[A-Z]/.test(ch) ? 0.62 : 0.53;
        }
        return units * fs;
      };

      const nodesSvg = nodes.map((n) => {
        const isSel = !isCompare && selectedId === n.id;
        const isExternal = Boolean(n.external);
        const isRisk = !isExternal && (n.status === "warn" || n.status === "critical");
        const c = statusColor(n.status);
        const dt = isCompare ? diffTags[n.id] : null;
        const isDimmed = isCompare && focusDelta && !dt;
        const isStepNodeHot = Boolean(!blast && activeStepInView && (activeStepInView.from === n.id || activeStepInView.to === n.id));
        const isStepDimmed = Boolean(!blast && activeStepInView && !isStepNodeHot);
        const isBlastOrigin = Boolean(blast && n.id === blastOriginId);
        const isBlastDirect = Boolean(blast && !isBlastOrigin && blastDirectSet.has(n.id));
        const blastTransRec = blast && !isBlastOrigin && !isBlastDirect ? blastTransMap.get(n.id) : null;
        const isBlastTrans = Boolean(blastTransRec);
        const isBlastDimmed = Boolean(blast && !blastImpactedSet.has(n.id));

        // Card border & accent logic: Monochrome-first for healthy, calm dashed recessed for external boundaries, semantic punctuation for risks/diffs/blast
        let rectStroke = "var(--svg-node-border)";
        let rectStrokeW = 1.1;
        let rectDash = isExternal ? ' stroke-dasharray="4 3"' : "";
        let leftBarSvg = "";
        let topTintSvg = "";
        let iconBg = isExternal ? "var(--content)" : "var(--surface-2)";
        let iconBorder = "var(--svg-node-border)";
        let iconStroke = "var(--muted-foreground)";
        let topRightSvg = "";
        let cardOpacity = "";
        let blastTagW = 0;

        const extTagSvg = '<g><rect x="' + (n.x + n.w - 36) + '" y="' + (n.y + 9) + '" width="28" height="15" rx="4" fill="var(--surface-2)" stroke="var(--border)" stroke-width="0.8"/>' +
          '<text x="' + (n.x + n.w - 22) + '" y="' + (n.y + 19.2) + '" text-anchor="middle" fill="var(--muted-foreground)" font-family="var(--font-mono)" font-size="7.8" font-weight="600">EXT</text></g>';

        if (isCompare) {
          if (dt === "NEW") {
            rectStroke = "var(--diff-add)";
            rectStrokeW = 1.5;
            topTintSvg = '<rect x="' + (n.x + 1) + '" y="' + (n.y + 1) + '" width="' + (n.w - 2) + '" height="31" rx="9" fill="var(--diff-add-bg)" pointer-events="none"/>';
            topRightSvg = '<g><rect x="' + (n.x + n.w - 41) + '" y="' + (n.y + 9) + '" width="33" height="16" rx="4" fill="var(--diff-add-bg)" stroke="var(--diff-add)" stroke-opacity="0.45" stroke-width="0.8"/>' +
              '<text x="' + (n.x + n.w - 24.5) + '" y="' + (n.y + 19.6) + '" text-anchor="middle" fill="var(--diff-add)" font-family="var(--font-mono)" font-size="8.2" font-weight="700">+NEW</text></g>';
          } else if (dt === "REMOVED") {
            rectStroke = "var(--diff-del)";
            rectStrokeW = 1.5;
            rectDash = ' stroke-dasharray="5 3"';
            cardOpacity = ' opacity="0.78"';
            topRightSvg = '<g><rect x="' + (n.x + n.w - 41) + '" y="' + (n.y + 9) + '" width="33" height="16" rx="4" fill="var(--diff-del-bg)" stroke="var(--diff-del)" stroke-opacity="0.45" stroke-width="0.8"/>' +
              '<text x="' + (n.x + n.w - 24.5) + '" y="' + (n.y + 19.6) + '" text-anchor="middle" fill="var(--diff-del)" font-family="var(--font-mono)" font-size="8.2" font-weight="700">−DEL</text></g>';
          } else if (dt === "CHANGED") {
            rectStroke = opts.compareSide === "B" ? "var(--diff-mod)" : "var(--svg-node-border)";
            rectStrokeW = opts.compareSide === "B" ? 1.5 : 1.15;
            topRightSvg = '<g><rect x="' + (n.x + n.w - 41) + '" y="' + (n.y + 9) + '" width="33" height="16" rx="4" fill="var(--diff-mod-bg)" stroke="var(--diff-mod)" stroke-opacity="0.45" stroke-width="0.8"/>' +
              '<text x="' + (n.x + n.w - 24.5) + '" y="' + (n.y + 19.6) + '" text-anchor="middle" fill="var(--diff-mod)" font-family="var(--font-mono)" font-size="8.2" font-weight="700">ΔMOD</text></g>';
          } else {
            topRightSvg = isExternal
              ? extTagSvg
              : '<circle cx="' + (n.x + n.w - 14) + '" cy="' + (n.y + 18) + '" r="3" fill="' + c + '"/>';
          }
        } else if (blast) {
          if (isBlastOrigin) {
            rectStroke = "var(--error)";
            rectStrokeW = 2;
            rectDash = "";
            iconBg = 'color-mix(in srgb, var(--error) 14%, var(--surface-2))';
            iconBorder = 'color-mix(in srgb, var(--error) 45%, var(--svg-node-border))';
            iconStroke = "var(--error)";
            const lbl = T.blastDownBadge;
            blastTagW = Math.max(36, Math.round(lbl.length * 6.2 + 12));
            topRightSvg = '<g><rect x="' + (n.x + n.w - blastTagW - 8) + '" y="' + (n.y + 9) + '" width="' + blastTagW + '" height="16" rx="4" fill="var(--diff-del-bg)" stroke="var(--diff-del)" stroke-opacity="0.55" stroke-width="0.9"/>' +
              '<text x="' + (n.x + n.w - blastTagW / 2 - 8) + '" y="' + (n.y + 19.6) + '" text-anchor="middle" fill="var(--diff-del)" font-family="var(--font-mono)" font-size="8" font-weight="700">' + esc(lbl) + '</text></g>';
          } else if (isBlastDirect) {
            rectStroke = "var(--warning)";
            rectStrokeW = 1.5;
            rectDash = isExternal ? ' stroke-dasharray="4 3"' : "";
            iconBg = 'color-mix(in srgb, var(--warning) 12%, var(--surface-2))';
            iconBorder = 'color-mix(in srgb, var(--warning) 40%, var(--svg-node-border))';
            iconStroke = "var(--warning)";
            const lbl = T.blastHop1Badge;
            blastTagW = Math.max(38, Math.round(lbl.length * 5.8 + 12));
            topRightSvg = '<g><rect x="' + (n.x + n.w - blastTagW - 8) + '" y="' + (n.y + 9) + '" width="' + blastTagW + '" height="16" rx="4" fill="rgba(210,153,34,0.14)" stroke="var(--warning)" stroke-opacity="0.5" stroke-width="0.85"/>' +
              '<text x="' + (n.x + n.w - blastTagW / 2 - 8) + '" y="' + (n.y + 19.6) + '" text-anchor="middle" fill="var(--warning-fg)" font-family="var(--font-mono)" font-size="7.9" font-weight="700">' + esc(lbl) + '</text></g>';
          } else if (isBlastTrans) {
            rectStroke = "var(--warning)";
            rectStrokeW = 1.2;
            rectDash = ' stroke-dasharray="5 3"';
            iconBg = 'color-mix(in srgb, var(--warning) 8%, var(--surface-2))';
            iconBorder = 'color-mix(in srgb, var(--warning) 30%, var(--svg-node-border))';
            iconStroke = "var(--warning)";
            const lbl = (LOCALE === "es" ? "SALTO " : "HOP ") + (blastTransRec.hop || 2);
            blastTagW = Math.max(38, Math.round(lbl.length * 5.8 + 12));
            topRightSvg = '<g><rect x="' + (n.x + n.w - blastTagW - 8) + '" y="' + (n.y + 9) + '" width="' + blastTagW + '" height="16" rx="4" fill="rgba(210,153,34,0.10)" stroke="var(--warning)" stroke-opacity="0.4" stroke-width="0.8"/>' +
              '<text x="' + (n.x + n.w - blastTagW / 2 - 8) + '" y="' + (n.y + 19.6) + '" text-anchor="middle" fill="var(--warning-fg)" font-family="var(--font-mono)" font-size="7.9" font-weight="700">' + esc(lbl) + '</text></g>';
          } else {
            topRightSvg = isExternal
              ? extTagSvg
              : '<circle cx="' + (n.x + n.w - 14) + '" cy="' + (n.y + 18) + '" r="3" fill="' + c + '"/>';
          }
        } else {
          if (isExternal) {
            topRightSvg = extTagSvg;
          } else {
            if (isRisk) {
              rectStroke = 'color-mix(in srgb, ' + c + ' 52%, var(--svg-node-border))';
              rectStrokeW = 1.25;
              leftBarSvg = '<rect x="' + (n.x + 0.6) + '" y="' + (n.y + 10) + '" width="2.5" height="' + (n.h - 20) + '" rx="1.25" fill="' + c + '"/>';
              iconBg = 'color-mix(in srgb, ' + c + ' 11%, var(--surface-2))';
              iconBorder = 'color-mix(in srgb, ' + c + ' 34%, var(--svg-node-border))';
              iconStroke = c;
            }
            const pulseSvg = n.status === "critical"
              ? '<circle class="pulse-ring" cx="' + (n.x + n.w - 14) + '" cy="' + (n.y + 18) + '" r="3.5" fill="none" stroke="' + c + '" stroke-width="1.3"/>'
              : "";
            topRightSvg = pulseSvg + '<circle cx="' + (n.x + n.w - 14) + '" cy="' + (n.y + 18) + '" r="3" fill="' + c + '"/>';
          }
        }

        if (!blast && isSel) {
          rectStroke = "var(--primary)";
          rectStrokeW = 2;
        } else if (!blast && isStepNodeHot && !isCompare) {
          rectStroke = "var(--primary)";
          rectStrokeW = 1.75;
        }
        const selRingSvg = isBlastOrigin
          ? '<rect x="' + (n.x - 3.5) + '" y="' + (n.y - 3.5) + '" width="' + (n.w + 7) + '" height="' + (n.h + 7) + '" rx="13.5" fill="none" stroke="var(--error)" stroke-width="3" stroke-opacity="0.22" pointer-events="none"/>'
          : (!blast && isSel
            ? '<rect x="' + (n.x - 3) + '" y="' + (n.y - 3) + '" width="' + (n.w + 6) + '" height="' + (n.h + 6) + '" rx="13" fill="none" stroke="var(--primary)" stroke-width="3" stroke-opacity="0.22" pointer-events="none"/>'
            : (!blast && isStepNodeHot && !isCompare
              ? '<rect x="' + (n.x - 2.5) + '" y="' + (n.y - 2.5) + '" width="' + (n.w + 5) + '" height="' + (n.h + 5) + '" rx="12.5" fill="none" stroke="var(--primary)" stroke-width="2" stroke-opacity="0.2" pointer-events="none"/>'
              : ""));

        // Bottom-right micro-pill: Single mode drillable (⊞ N) OR Compare mode internal diff (⊞ ΔN)
        let rightPillSvg = "";
        let rightPillW = 0;
        let drillViewAttr = "";
        let compareDrillAttrs = "";
        if (!isCompare && n.childViewId && SPEC.views && SPEC.views[n.childViewId]) {
          const intCount = (SPEC.views[n.childViewId].nodes || []).filter((x) => !x.external).length;
          const pTxt = "⊞ " + intCount;
          rightPillW = Math.max(36, Math.round(pTxt.length * 6.4 + 14));
          const px = n.x + n.w - rightPillW - 10;
          const py = n.y + n.h - 24;
          drillViewAttr = ' data-child-view="' + esc(n.childViewId) + '"';
          rightPillSvg = '<g class="node-drill-pill" data-drill-view="' + esc(n.childViewId) + '" data-drill-node="' + esc(n.id) + '">' +
            '<title>' + esc(T.openInternals(intCount)) + '</title>' +
            '<rect x="' + px + '" y="' + py + '" width="' + rightPillW + '" height="17" rx="4.5" fill="var(--surface-2)" stroke="var(--border)" stroke-width="0.9"/>' +
            '<text x="' + (px + rightPillW / 2) + '" y="' + (py + 11.6) + '" text-anchor="middle" fill="var(--secondary-fg)" font-family="var(--font-mono)" font-size="9.4" font-weight="600">' + esc(pTxt) + '</text>' +
          '</g>';
        } else if (isCompare && internalDiffs && internalDiffs[n.id]) {
          const idiff = internalDiffs[n.id];
          const dTotal = idiff.summary ? idiff.summary.totalChanges : 0;
          const pTxt = dTotal > 0 ? ("⊞ Δ" + dTotal) : "⊞ =";
          rightPillW = Math.max(44, Math.round(pTxt.length * 6.1 + 14));
          const px = n.x + n.w - rightPillW - 10;
          const py = n.y + n.h - 24;
          compareDrillAttrs = ' data-compare-from-view="' + esc(idiff.fromViewId || "") + '" data-compare-to-view="' + esc(idiff.toViewId || "") + '"';
          rightPillSvg = '<g class="node-compare-drill-pill" data-compare-from-view="' + esc(idiff.fromViewId || "") + '" data-compare-to-view="' + esc(idiff.toViewId || "") + '" data-compare-node="' + esc(n.id) + '">' +
            '<title>' + esc(T.compareInternals(dTotal)) + '</title>' +
            '<rect x="' + px + '" y="' + py + '" width="' + rightPillW + '" height="17" rx="4.5" fill="var(--diff-mod-bg)" stroke="var(--diff-mod)" stroke-opacity="0.52" stroke-width="0.9"/>' +
            '<text x="' + (px + rightPillW / 2) + '" y="' + (py + 11.6) + '" text-anchor="middle" fill="var(--diff-mod)" font-family="var(--font-mono)" font-size="9.1" font-weight="700">' + esc(pTxt) + '</text>' +
          '</g>';
        }

        // Bottom-left metadata chip: neutral monospace for healthy, semantic tint for risk; capped so it NEVER touches bottom-right drill pill
        let badgeSvg = "";
        const skipRedundantExtBadge = isExternal && /^external$/i.test(String(n.badge || "").trim());
        if (n.badge && !skipRedundantExtBadge) {
          const maxChipW = rightPillW > 0 ? Math.max(46, n.w - rightPillW - 28) : (n.w - 24);
          let badgeFs = 9.5;
          let badgeStr = String(n.badge);
          let chipW = Math.max(54, Math.round(estTextW(badgeStr, badgeFs) + 15));
          if (chipW > maxChipW) {
            badgeFs = 8.7;
            chipW = Math.max(46, Math.round(estTextW(badgeStr, badgeFs) + 13));
          }
          if (chipW > maxChipW) {
            chipW = maxChipW;
            let cut = badgeStr.length - 1;
            while (cut > 3 && estTextW(badgeStr.slice(0, cut) + "…", badgeFs) + 12 > maxChipW) cut--;
            badgeStr = badgeStr.slice(0, cut) + "…";
          }
          const chipFill = (!isCompare && isRisk) ? ('color-mix(in srgb, ' + c + ' 11%, transparent)') : "var(--svg-chip-bg)";
          const chipStroke = (!isCompare && isRisk) ? ('color-mix(in srgb, ' + c + ' 38%, transparent)') : "var(--svg-node-border)";
          const chipText = (!isCompare && isRisk) ? (n.status === "critical" ? "var(--error-fg)" : "var(--warning-fg)") : "var(--muted-foreground)";
          badgeSvg = '<rect x="' + (n.x + 12) + '" y="' + (n.y + n.h - 24) + '" width="' + chipW + '" height="17" rx="4.5" fill="' + chipFill + '" stroke="' + chipStroke + '" stroke-width="0.85"/>' +
            '<text x="' + (n.x + 18.5) + '" y="' + (n.y + n.h - 12.6) + '" fill="' + chipText + '" font-family="var(--font-mono)" font-size="' + badgeFs + '" font-weight="500">' + esc(badgeStr) + '</text>';
        }

        // Untruncated node title with graceful font-size scaling so it never collides with top-right pills (EXT, +NEW, ΔMOD, DOWN, HOP 1/2)
        const rawTitle = String(n.label || "");
        const hasDiffTag = Boolean(isCompare && dt);
        const hasBlastTag = Boolean(blastTagW > 0);
        const hasExtTag = Boolean(isExternal && !hasDiffTag && !hasBlastTag);
        const titleX = (hasDiffTag || hasBlastTag) ? (n.x + 35) : (n.x + 37);
        const rightReserve = hasBlastTag ? (blastTagW + 13) : (hasDiffTag ? 46 : (hasExtTag ? 40 : 22));
        const titleMaxW = Math.max(60, n.w - (titleX - n.x) - rightReserve);
        let titleFontSz = 12.4;
        if (estTextW(rawTitle, 12.4) > titleMaxW) titleFontSz = 11.4;
        if (estTextW(rawTitle, titleFontSz) > titleMaxW) titleFontSz = 10.6;
        if (estTextW(rawTitle, titleFontSz) > titleMaxW) titleFontSz = 9.9;
        const displayTitle = rawTitle;

        const rectFill = isExternal ? "var(--svg-ext-bg)" : ('url(#node-grad-' + uid + ')');
        const filterAttr = isExternal ? "" : (' filter="url(#node-shadow-' + uid + ')"');
        const titleOpacityAttr = isExternal ? ' opacity="0.88"' : "";

        const navAttr = opts.diagram ? ' role="button" tabindex="0" aria-label="' + esc(n.fullPath + ' · ' + n.sub) + '"' : '';
        return '<g class="node-group' + (isDimmed ? ' is-dimmed' : '') + (isStepDimmed ? ' is-step-dimmed' : '') + (isBlastDimmed ? ' is-blast-dimmed' : '') + '" data-node="' + esc(n.id) + '" data-env="' + esc(envKey) + '"' + navAttr + drillViewAttr + compareDrillAttrs + filterAttr + cardOpacity + '>' +
          (opts.diagram ? '<title>' + esc(n.fullPath) + '</title>' : '') +
          selRingSvg +
          '<rect class="node-rect" x="' + n.x + '" y="' + n.y + '" width="' + n.w + '" height="' + n.h + '" rx="10" fill="' + rectFill + '" stroke="' + rectStroke + '" stroke-width="' + rectStrokeW + '"' + rectDash + '/>' +
          topTintSvg +
          leftBarSvg +
          '<rect x="' + (n.x + 10) + '" y="' + (n.y + 9) + '" width="21" height="21" rx="5.5" fill="' + iconBg + '" stroke="' + iconBorder + '" stroke-width="0.85"/>' +
          nodeCategoryIcon(n, n.x + 13.5, n.y + 12.5, iconStroke) +
          topRightSvg +
          '<text x="' + titleX + '" y="' + (n.y + 23.5) + '" fill="var(--svg-title)" font-size="' + titleFontSz + '" font-weight="650" letter-spacing="-0.015em"' + titleOpacityAttr + '>' + esc(displayTitle) + '</text>' +
          '<text x="' + (n.x + 12) + '" y="' + (n.y + 45.5) + '" fill="var(--svg-sub)" font-size="10.6">' + esc(n.sub || "") + '</text>' +
          badgeSvg + rightPillSvg + '</g>';
      }).join("");

      const transform = opts.zoom && opts.zoom !== 1 ? ' style="transform: scale(' + opts.zoom + ');"' : "";
      return '<svg class="canvas-svg" viewBox="' + vb + '"' + transform + '>' + defs + zonesSvg + edgesSvg + nodesSvg + '</svg>';
    }

    function loadTheme() {
      const ht = _hp.get("theme");
      if (ht === "light" || ht === "dark") return ht;
      try { return localStorage.getItem("infra-lens-theme") === "light" ? "light" : "dark"; } catch { return "dark"; }
    }
    function applyTheme(t) {
      document.documentElement.dataset.theme = t;
      try { localStorage.setItem("infra-lens-theme", t); } catch {}
    }
    let currentTheme = loadTheme();
    applyTheme(currentTheme);

    function profileBar() {
      const active = SPEC.activeAssessment;
      if (!active) return "";
      const es = LOCALE === "es";
      const label = es ? "Perfil de despliegue" : "Deployment profile";
      const choices = SOURCE_SPEC.assessmentPlan.profiles.concat({ id: "all", label: es ? "Todos los perfiles" : "All profiles" });
      const p = active.profiles.length === 1 ? active.profiles[0] : null;
      const context = p ? [p.environment, p.role, reviewScope(p), p.exposure, p.stage].filter(Boolean).join(" · ") :
        active.profiles.length + (es ? " perfiles · hallazgos únicos" : " profiles · unique findings");
      const options = choices.map(c => '<option value="' + esc(c.id) + '"' + (c.id === active.id ? " selected" : "") + '>' + esc(c.label || c.id) + '</option>').join("");
      const urgent = urgentVerifications(SPEC.findings);
      return '<div class="row-between" style="border-top:1px solid var(--border);padding-top:10px">' +
        '<div class="row"><label class="xs semibold" for="deployment-profile">' + label + '</label>' +
        '<select id="deployment-profile" class="select">' + options + '</select>' +
        '<span class="xs muted">' + esc(context) + '</span></div>' +
        '<span id="profile-total" class="badge badge-neutral" aria-live="polite">' + SPEC.findings.length +
        (es ? " acciones" : " actions") + ' · ' + urgent + (es ? " verificaciones urgentes" : " urgent checks") +
        ' · ' + active.excluded.length + (es ? " fuera de la lista" : " set aside") +
        ' · ' + active.outsideScope + (es ? " fuera del perfil" : " outside profile") + '</span></div>';
    }

    function renderHeader() {
      const results = queryFindings(SPEC);
      const fSummary = results.summary;
      const blocking = results.decisions?.blocker ?? fSummary.critical;
      const pending = results.decisions?.verify ?? fSummary.high;
      const activeViewObj = getView(SPEC, state.activeViewId || state.env) || {};
      const costPreview = estimateCost(SPEC, state.cost);
      const costDisplay = costHeadline(costPreview);
      const cmpAObj = state.compareViewA || state.compareViewB
        ? (state.compareViewA ? getView(SPEC, state.compareViewA) : { nodes: [] })
        : (SPEC.environments?.[state.compareA] || {});
      const cmpBObj = state.compareViewA || state.compareViewB
        ? (state.compareViewB ? getView(SPEC, state.compareViewB) : { nodes: [] })
        : (SPEC.environments?.[state.compareB] || {});
      const nodesDisplay = (state.compareMode && ENV_KEYS.length > 1)
        ? ((cmpAObj?.nodes || []).length + " → " + (cmpBObj?.nodes || []).length)
        : String((activeViewObj.nodes || []).length);

      return '<header class="card col" style="gap:10px;">' +
        '<div class="row-between">' +
          '<div class="row" style="gap:12px;">' +
            '<div style="width:38px;height:38px;border-radius:9px;display:flex;align-items:center;justify-content:center;background:var(--surface-2);border:1px solid var(--border);">' +
              '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="var(--foreground)" stroke-width="1.9"><rect x="2" y="3" width="8" height="7" rx="1.5"/><rect x="14" y="3" width="8" height="7" rx="1.5"/><rect x="8" y="14" width="8" height="7" rx="1.5"/><path d="M6 10v2a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-2"/><path d="M12 12v2"/></svg>' +
            '</div>' +
            '<div>' +
              '<div class="row" style="gap:8px;"><span class="lg" style="letter-spacing:-0.02em;">' + esc(SPEC.project?.name || "Project") + '</span><span class="badge badge-neutral">' + T.studioTag + '</span>' +
              (SPEC.project?.kind ? '<span class="badge badge-neutral mono" title="' + esc(SPEC.project.kindSignal || "") + '">kind: ' + esc(SPEC.project.kind) + '</span>' : '') +
              (SPEC.project?.appliedRules ? '<span class="xs mono muted" title="' + esc((SPEC.project.appliedRules.skipped || []).map((s) => (s.rule || s) + ": " + (s.reason || "")).join(" | ")) + '">rules: ' + esc((SPEC.project.appliedRules.applied || []).join(", ") || "none") + '</span>' : '') +
              (SPEC.project?.org ? '<span class="xs muted">' + esc(SPEC.project.org) + '</span>' : '') + '</div>' +
              '<div class="xs muted">' + esc(SPEC.project?.subtitle || SPEC.project?.tagline || "") + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="row" style="gap:10px;">' +
            '<div class="metric-cluster">' +
              '<div class="metric-item"><span class="metric-label">' + (results.decisions ? (LOCALE === "es" ? "Bloqueos" : "Blockers") : T.kpiCritical) + '</span><span class="metric-val">' + (blocking > 0 ? '<span class="dot" style="background:var(--error);"></span>' : '') + blocking + '</span></div>' +
              '<div class="metric-item"><span class="metric-label">' + (results.decisions ? (LOCALE === "es" ? "Por verificar" : "To verify") : T.kpiHigh) + '</span><span class="metric-val">' + (pending > 0 ? '<span class="dot" style="background:var(--warning);"></span>' : '') + pending + '</span></div>' +
              '<div class="metric-item"><span class="metric-label">' + T.kpiNodes + '</span><span class="metric-val">' + esc(nodesDisplay) + '</span></div>' +
              '<div class="metric-item"><span class="metric-label">' + T.kpiCost + '</span><span class="metric-val" id="cost-headline">' + esc(costDisplay) + '</span></div>' +
            '</div>' +
            '<div class="toolbar-group">' +
              '<button class="btn btn-sm" data-action="toggle-theme" title="Toggle theme (T)">' + (currentTheme === "dark" ? "☀ Light" : "☾ Dark") + '</button>' +
              '<button class="btn btn-sm" data-action="import-spec">' + (LOCALE === "es" ? "Importar" : "Import") + '</button>' +
              '<button class="btn btn-sm" data-action="export-spec">' + (LOCALE === "es" ? "Exportar" : "Export") + '</button>' +
              '<input type="file" id="spec-file-input" accept=".json,application/json" class="hidden" />' +
            '</div>' +
          '</div>' +
        '</div>' +
        profileBar() +
        '<div class="row-between" style="border-top:1px solid var(--border);padding-top:9px;">' +
          '<nav class="tabs" style="border-top:none;padding-top:0;">' +
            Object.entries(T.tabs).map(([k, lbl]) =>
              '<button class="tab-btn' + (state.tab === k ? " active" : "") + '" data-tab="' + k + '">' + esc(lbl) + '</button>'
            ).join("") +
          '</nav>' +
          '<span class="xs muted" style="display:flex;align-items:center;gap:5px;"><span class="kbd">1-6</span><span class="kbd">T</span><span class="kbd">B</span><span class="kbd">+/-</span><span class="kbd">Esc</span><span class="kbd">/</span></span>' +
        '</div>' +
      '</header>';
    }

    function shortFlowStepLabel(key, flow) {
      if (flow && flow.shortTitle) return flow.shortTitle;
      if (SPEC.flowLabels && SPEC.flowLabels[key]) return SPEC.flowLabels[key];
      const raw = String((flow && flow.title) || key).replace(/\s*\([^)]*\)\s*$/g, "").trim();
      if (raw.length <= 16) return raw;
      const words = raw.split(/\s+/);
      let out = "";
      for (const w of words) {
        if (out && (out + " " + w).length > 15) break;
        out = out ? (out + " " + w) : w;
      }
      return out || raw.slice(0, 15);
    }

    function buildComparePayload() {
      const isInternalCompare = Boolean(state.compareViewA || state.compareViewB);
      if (!isInternalCompare) {
        const diff = diffEnvironments(SPEC, state.compareA, state.compareB);
        return {
          isInternalCompare: false,
          diff,
          viewAKey: state.compareA,
          viewBKey: state.compareB,
          fromName: diff.fromEnv.name,
          toName: diff.toEnv.name,
          fromCount: diff.fromEnv.nodeCount,
          toCount: diff.toEnv.nodeCount,
          fromSlug: diff.fromEnv.key,
          toSlug: diff.toEnv.key,
          level: "L2",
          parentLabel: "",
          internalDiffs: diff.internalDiffs || {},
          suggestedAgentPrompt: diff.suggestedAgentPrompt,
        };
      }

      const vA = state.compareViewA ? getView(SPEC, state.compareViewA) : null;
      const vB = state.compareViewB ? getView(SPEC, state.compareViewB) : null;
      let diff = null;
      if (vA && vB) {
        diff = diffViews(SPEC, state.compareViewA, state.compareViewB);
      } else {
        const nodesA = vA ? (vA.nodes || []) : [];
        const nodesB = vB ? (vB.nodes || []) : [];
        const edgesA = vA ? (vA.edges || []) : [];
        const edgesB = vB ? (vB.edges || []) : [];
        const addedNodes = vB ? nodesB.map((n) => ({ id: n.id, label: n.label, sub: n.sub, status: n.status, role: n.role, tech: n.tech, ...(n.external ? { external: true } : {}) })) : [];
        const removedNodes = vA ? nodesA.map((n) => ({ id: n.id, label: n.label, sub: n.sub, status: n.status, role: n.role, ...(n.external ? { external: true } : {}) })) : [];
        const addedEdges = vB ? edgesB.map((e) => ({ from: e.from, to: e.to, label: e.label, tone: e.tone || "default" })) : [];
        const removedEdges = vA ? edgesA.map((e) => ({ from: e.from, to: e.to, label: e.label, tone: e.tone || "default" })) : [];
        const totalChanges = addedNodes.length + removedNodes.length + addedEdges.length + removedEdges.length;
        const impacted = new Set([...addedNodes.map((n) => n.id), ...removedNodes.map((n) => n.id)]);
        if (state.compareNodeId) impacted.add(state.compareNodeId);
        const affectedFindings = (SPEC.findings || []).filter((f) => (f.nodeIds || []).some((nid) => impacted.has(nid)));
        diff = {
          exportKind: "infra-view-diff",
          schemaVersion: SPEC.schemaVersion || SPEC.specVersion || "2.1.0",
          project: SPEC.project,
          fromView: { key: state.compareViewA || "none", kind: "view", level: (vA && vA.level) || (vB && vB.level) || "L3", title: (vA && vA.title) || T.noChildView, nodeCount: nodesA.length },
          toView: { key: state.compareViewB || "none", kind: "view", level: (vB && vB.level) || (vA && vA.level) || "L3", title: (vB && vB.title) || T.noChildView, nodeCount: nodesB.length },
          summary: { addedNodes: addedNodes.length, removedNodes: removedNodes.length, changedNodes: 0, addedEdges: addedEdges.length, removedEdges: removedEdges.length, changedEdges: 0, totalChanges, affectedFindings: affectedFindings.length },
          addedNodes,
          removedNodes,
          changedNodes: [],
          addedEdges,
          removedEdges,
          changedEdges: [],
          affectedFindings,
        };
      }
      const level = (vB && vB.level) || (vA && vA.level) || "L3";
      const parentNodeId = state.compareNodeId || (vB && vB.parentNodeId) || (vA && vA.parentNodeId) || "";
      const parentNodeObj = (SPEC.environments?.[state.compareB]?.nodes || []).find((n) => n.id === parentNodeId)
        || (SPEC.environments?.[state.compareA]?.nodes || []).find((n) => n.id === parentNodeId);
      const parentLabel = (parentNodeObj && parentNodeObj.label) || (vB && vB.title) || (vA && vA.title) || parentNodeId || "Internals";
      const fromName = (vA && vA.title) || (state.compareViewA || T.noChildView);
      const toName = (vB && vB.title) || (state.compareViewB || T.noChildView);
      const prompt = 'Review the C4 ' + level + ' internal architecture diff for "' + parentLabel + '" from "' + fromName + '" (' + (state.compareViewA || "none") + ') to "' + toName + '" (' + (state.compareViewB || "none") + ') in ' + (SPEC.project?.name || "this project") + '. Update ADRs, service modules, and tests to reflect +' + diff.summary.addedNodes + ' added, −' + diff.summary.removedNodes + ' removed, and Δ' + diff.summary.changedNodes + ' modified internal components.';
      return {
        isInternalCompare: true,
        diff,
        viewAKey: state.compareViewA,
        viewBKey: state.compareViewB,
        fromName,
        toName,
        fromCount: diff.fromView.nodeCount,
        toCount: diff.toView.nodeCount,
        fromSlug: state.compareViewA || "none",
        toSlug: state.compareViewB || "none",
        level,
        parentLabel,
        internalDiffs: {},
        suggestedAgentPrompt: prompt,
      };
    }

    function navigateToFlowStep(stepNum) {
      const wt = state.flow !== "all" ? getFlowWalkthrough(SPEC, state.flow) : { found: false, steps: [] };
      if (!wt.found || !wt.steps.length) {
        state.activeFlowStep = 0;
        render();
        return;
      }
      if (!stepNum || stepNum <= 0) {
        state.activeFlowStep = 0;
        render();
        return;
      }
      const stObj = wt.steps.find((s) => s.step === stepNum);
      if (!stObj) return;
      state.activeFlowStep = stObj.step;
      if (stObj.isChildView && SPEC.views && SPEC.views[stObj.viewId]) {
        state.activeViewId = stObj.viewId;
        if (stObj.parentEnv && SPEC.environments?.[stObj.parentEnv]) state.env = stObj.parentEnv;
      } else if (SPEC.environments?.[stObj.viewId]) {
        state.env = stObj.viewId;
        state.activeViewId = null;
      }
      const viewObj = getView(SPEC, state.activeViewId || state.env);
      if (viewObj && (viewObj.nodes || []).some((n) => n.id === stObj.to)) {
        state.selectedNode = stObj.to;
      } else if (viewObj && (viewObj.nodes || []).some((n) => n.id === stObj.from)) {
        state.selectedNode = stObj.from;
      }
      render();
    }

    function drillIntoView(viewId) {
      if (!viewId || !SPEC.views || !SPEC.views[viewId]) return;
      const v = SPEC.views[viewId];
      if (v.parentEnv && SPEC.environments?.[v.parentEnv]) state.env = v.parentEnv;
      state.activeViewId = viewId;
      state.blastMode = false;
      state.blastNodeId = null;
      const firstInternal = (v.nodes || []).find((n) => !n.external) || (v.nodes || [])[0];
      state.selectedNode = firstInternal ? firstInternal.id : null;
      state.zoom = 1;
      render();
    }

    function drillUpOneLevel() {
      if (state.compareMode && (state.compareViewA || state.compareViewB)) {
        state.compareViewA = null;
        state.compareViewB = null;
        state.compareNodeId = null;
        state.zoom = 1;
        render();
        return true;
      }
      if (!state.compareMode && state.activeViewId) {
        const info = getNodeInternals(SPEC, state.env, null, state.activeViewId);
        const crumbs = info.breadcrumbs || [];
        if (crumbs.length >= 2) {
          const prev = crumbs[crumbs.length - 2];
          const cur = crumbs[crumbs.length - 1];
          if (prev.kind === "environment") {
            state.env = prev.viewId;
            state.activeViewId = null;
            state.selectedNode = cur.nodeId || (SPEC.environments?.[prev.viewId]?.nodes?.[0]?.id || null);
          } else {
            state.activeViewId = prev.viewId;
            state.selectedNode = cur.nodeId || (SPEC.views[prev.viewId]?.nodes?.[0]?.id || null);
          }
        } else {
          state.activeViewId = null;
          state.selectedNode = SPEC.environments?.[state.env]?.nodes?.[0]?.id || null;
        }
        state.zoom = 1;
        render();
        return true;
      }
      return false;
    }

    const buildIndexes = new WeakMap();
    function buildPage() {
      if (!SPEC.project?.coverage || state.compareMode || state.activeViewId) return null;
      // getView returns a fresh wrapper. Key navigation by the stable source environment.
      const env = SPEC.environments?.[state.env];
      if (!buildIndexes.has(env)) buildIndexes.set(env, createBuildOverview(env, SPEC.project.name, LOCALE));
      const index = buildIndexes.get(env);
      if (!index) return null;
      const focus = state.buildOptions.focus || (state.selectedNode !== SPEC.defaultNode ? state.selectedNode : null);
      return index.page({ ...state.buildOptions, focus, connected: state.blastMode });
    }

    function buildButton(action, value, caption, active = false) {
      return '<button class="btn btn-sm' + (active ? ' active' : '') + '" data-action="build-' + action +
        '" data-val="' + esc(value) + '">' + esc(caption) + '</button>';
    }

    function buildPager(action, list) {
      if (list.pages <= 1) return '';
      return '<div class="build-nav mono xs">' +
        (list.page > 0 ? buildButton(action, list.page - 1, LOCALE === "es" ? "‹ Anterior" : "‹ Prev") : '') +
        '<span>' + (list.page + 1) + ' / ' + list.pages + '</span>' +
        (list.page + 1 < list.pages ? buildButton(action, list.page + 1, LOCALE === "es" ? "Siguiente ›" : "Next ›") : '') +
      '</div>';
    }

    function renderBuildNavigation(page) {
      const es = LOCALE === "es";
      const { trail, focus, query, children } = page;
      const heading = query ? (es ? "Resultados" : "Matches") : !page.connected ?
        (es ? "Subdirectorios y componentes" : "Subdirectories and components") :
        (es ? "Módulos conectados" : "Connected modules");
      const hint = es ? "Buscar una ruta" : "Find a module path";
      return '<div class="row-between">' +
        '<nav class="build-nav" aria-label="' + (es ? 'Directorio' : 'Directory') + '">' +
          trail.map(t => t === focus ? '<strong class="sm" style="overflow-wrap:anywhere;">' + esc(t.name) + '</strong>' :
            buildButton("go", t.key, t.name)).join('<span class="muted">/</span>') +
        '</nav>' +
        '<form class="build-nav" id="build-search">' +
          '<input type="search" class="input" aria-label="' + hint + '" placeholder="' + hint + '" value="' + esc(query) + '">' +
          '<button class="btn btn-sm" type="submit">' + (es ? "Buscar" : "Search") + '</button>' +
          (query ? buildButton("clear", "", es ? "Limpiar" : "Clear") : "") +
        '</form></div>' +
        '<div class="row-between xs muted"><span aria-live="polite">' + heading + ' · ' + children.total +
          ' &nbsp; · &nbsp; ' + (es ? "× indica referencias agrupadas" : "× counts grouped references") +
        '</span>' + buildPager("page", children) + '</div>';
    }

    function renderBuildReferences(page) {
      const { references, section, sections } = page;
      const es = LOCALE === "es";
      const names = es ? { outgoing: "Salientes", local: "Internas", incoming: "Entrantes", declarations: "Declaraciones" }
        : { outgoing: "Outgoing", local: "Internal", incoming: "Incoming", declarations: "Declarations" };
      const options = Object.keys(names).filter(k => sections[k].length);
      if (!options.length) return '';
      const rows = references.items.map(item => {
        if (section === "declarations") {
          return '<div class="build-ref xs"><code>' + esc(item.name) + '</code>' +
            '<span class="mono muted">' + esc(item.file) + '</span>' +
            '<span>' + esc(item.variable || item.kind) + '</span></div>';
        }
        const { edge, from, to } = item;
        const peer = section === "incoming" ? from : to;
        const label = peer.path || peer.name;
        const citation = [edge.buildResolution, edge.file, ...(edge.definitions || []), (from !== to || !page.focus.node) && edge.source]
          .filter(Boolean).map(esc).join(" · ");
        const endpoints = !page.focus.node && section === "local"
          ? '<div class="build-nav">' + buildButton("go", from.key, from.path || from.name) +
            (from === to ? '' : buildButton("go", to.key, "→ " + label)) + '</div>'
          : from === to ? '<span class="mono">' + esc(edge.source || label) + '</span>'
            : buildButton("go", peer.key, (section === "incoming" ? "← " : "→ ") + label);
        return '<div class="build-ref xs">' +
          '<div><span class="semibold">' + esc(edge.variable || edge.kind || edge.label) + '</span>' +
            (edge.target ? ' <code>' + esc(edge.target) + '</code>' : '') + '</div>' +
          '<span class="mono muted">' + citation + '</span>' +
          endpoints +
        '</div>';
      }).join("");
      return '<div class="build-refs"><div class="row-between">' +
        '<div class="build-nav"><strong class="sm">' + (es ? 'Referencias' : 'References') + '</strong>' +
        options.map(k => buildButton("section", k, names[k] + " · " + sections[k].length, section === k)).join("") +
        '</div>' + buildPager("ref-page", references) + '</div>' + rows + '</div>';
    }

    function openBuildEntry(key) {
      const index = buildIndexes.get(SPEC.environments?.[state.env]);
      const entry = index?.byKey.get(key);
      if (!entry) return;
      state.buildOptions = { focus: key };
      state.selectedNode = entry.node?.id || null;
      if (!state.selectedNode) {
        state.blastMode = false;
        state.blastNodeId = null;
      }
      if (state.blastMode) state.blastNodeId = state.selectedNode;
      state.zoom = 1;
      render();
    }

    function renderOrgDependencies() {
      if (!SPEC.org?.edges || !SPEC.org?.unmatched) return "";
      const { edges, unmatched } = SPEC.org;
      const es = LOCALE === "es";
      const cite = site => esc(site.file + (site.line == null ? "" : ":" + site.line) + " @ " + site.revision) +
        (site.text ? " · " + esc(site.text) : "") +
        (site.dependencyClass ? " · " + esc(site.dependencyClass) : "") +
        (site.identity?.source ? " [" + esc(site.identity.source) + "]" : "") +
        (site.version ? " · " + esc(site.version) : "");
      const row = edge => '<li><strong>' + esc(edge.from) + " → " + esc(edge.to || edge.declared || "?") +
        '</strong> · ' + esc(edge.kind || edge.reason) +
        (edge.dependencyClass ? " · " + esc(edge.dependencyClass) : "") +
        (edge.detail ? " · " + esc(edge.detail) : "") +
        (edge.sites?.length ? '<ul>' + edge.sites.map(site => '<li><code>' + cite(site) + '</code></li>').join("") + '</ul>' : "") +
        '</li>';
      const section = (title, values, open = false) => '<details' + (open ? ' open' : '') + '><summary>' +
        esc(title) + ' (' + values.length + ')</summary><ul>' + values.map(row).join("") + '</ul></details>';
      return '<section id="org-dependency-evidence" class="card col"><strong>' +
        (es ? "Evidencia entre repositorios" : "Repository dependency evidence") + '</strong>' +
        section(es ? "Conectadas" : "Joined", edges.filter(edge => edge.joined ?? edge.inSet), true) +
        section(es ? "Declaraciones internas" : "Internal declarations", edges.filter(edge => edge.joinStatus === "self")) +
        section(es ? "Identidad no verificada" : "Unverified identity", edges.filter(edge => edge.joinStatus === "identity-unverified")) +
        section(es ? "Destinos no escaneados" : "Destinations not scanned", edges.filter(edge => !edge.inSet)) +
        section(es ? "Sin resolver" : "Unresolved", unmatched) + '</section>';
    }

    function renderTopologyTab() {
      if (!ENV_KEYS.length) return sectionOmissions("topology");
      const currentViewKey = state.activeViewId || state.env;
      const activeView = getView(SPEC, currentViewKey) || SPEC.environments?.[state.env] || {};
      if (SPEC.project?.coverage && !activeView.nodes?.length) {
        return '<div class="card">' + (LOCALE === "es" ? "No se detectaron componentes." : "No components detected.") + '</div>';
      }
      const isDrilledIn = Boolean(state.activeViewId && SPEC.views && SPEC.views[state.activeViewId]);
      const internalsInfo = isDrilledIn ? getNodeInternals(SPEC, state.env, null, state.activeViewId) : null;
      const baseFlowKeys = Object.keys(SPEC.flowLabels || SPEC.flowDescriptions || { all: "All" });
      const walkthroughList = listFlows(SPEC);
      const extraWalkthroughs = walkthroughList.filter((w) => !baseFlowKeys.includes(w.key));
      const activeWalkthrough = state.flow !== "all" ? getFlowWalkthrough(SPEC, state.flow) : { found: false, steps: [] };
      const activeStepObj = activeWalkthrough.found && state.activeFlowStep > 0
        ? (activeWalkthrough.steps.find((s) => s.step === state.activeFlowStep) || null)
        : null;
      const overview = buildPage();
      const node = overview ? overview.focus.node :
        (activeView.nodes || []).find((n) => n.id === state.selectedNode) || (activeView.nodes || [])[0];
      const linkedFindings = node ? (SPEC.findings || []).filter((f) => (f.nodeIds || []).includes(node.id)) : [];
      const activeBlastNodeId = state.blastMode && !state.compareMode
        ? ((activeView.nodes || []).some((n) => n.id === state.blastNodeId) ? state.blastNodeId : (node ? node.id : null))
        : null;
      const blastResult = activeBlastNodeId ? runBlastRadius(currentViewKey, activeBlastNodeId) : null;
      const isBlastActive = Boolean(blastResult && blastResult.found);

      const zoomCluster = '<div class="toolbar-group">' +
        '<button class="btn btn-sm btn-icon" data-action="zoom" data-val="out" title="Zoom out (−)">−</button>' +
        '<span class="xs mono muted" style="padding:0 5px;">' + Math.round(state.zoom * 100) + '%</span>' +
        '<button class="btn btn-sm btn-icon" data-action="zoom" data-val="in" title="Zoom in (+)">+</button>' +
        '<button class="btn btn-sm" data-action="zoom" data-val="reset" title="Reset zoom (0)">' + T.zoomFit + '</button>' +
      '</div>';

      const exportSvgPngCluster = '<div class="toolbar-group">' +
        '<button class="btn btn-sm" data-action="export-svg" title="' + esc(T.exportSvg) + '">SVG</button>' +
        '<button class="btn btn-sm" data-action="export-png" title="' + esc(T.exportPng) + '">PNG</button>' +
        '<button class="btn btn-sm" data-action="copy-mermaid" title="' + (LOCALE === "es" ? "Copiar diagrama Mermaid" : "Copy Mermaid diagram") + '">Mermaid</button>' +
      '</div>';

      const topBar = '<div class="card row-between" style="padding:9px 12px;">' +
        '<div class="row" style="gap:8px;">' +
          '<div class="toolbar-group">' +
            '<button class="btn btn-sm' + (!state.compareMode ? " active" : "") + '" data-action="set-compare" data-val="false">' + T.modeSingle + '</button>' +
            (ENV_KEYS.length > 1 ? '<button class="btn btn-sm' + (state.compareMode ? " active" : "") + '" data-action="set-compare" data-val="true">' + T.modeCompare + '</button>' : '') +
          '</div>' +
          (!state.compareMode
            ? '<div class="toolbar-group">' + ENV_KEYS.map((k) => '<button class="btn btn-sm' + (state.env === k ? " active" : "") + '" data-action="set-env" data-val="' + esc(k) + '">' + esc(SPEC.environments?.[k].shortName || SPEC.environments?.[k].name || k) + '</button>').join("") + '</div>'
            : '<div class="row" style="gap:5px;">' +
                '<span class="cmp-pill">A</span>' +
                '<select class="select select-sm" id="sel-comp-a">' + ENV_KEYS.map((k) => '<option value="' + esc(k) + '"' + (state.compareA === k ? " selected" : "") + '>' + esc(SPEC.environments?.[k].shortName || k) + '</option>').join("") + '</select>' +
                '<button class="btn btn-sm btn-icon" data-action="swap-compare" title="Swap A ⇄ B">⇄</button>' +
                '<span class="cmp-pill">B</span>' +
                '<select class="select select-sm" id="sel-comp-b">' + ENV_KEYS.map((k) => '<option value="' + esc(k) + '"' + (state.compareB === k ? " selected" : "") + '>' + esc(SPEC.environments?.[k].shortName || k) + '</option>').join("") + '</select>' +
              '</div>'
          ) +
        '</div>' +
        '<div class="row" style="gap:8px;">' +
          (!state.compareMode
            ? zoomCluster +
              exportSvgPngCluster +
              '<button class="btn btn-sm" data-action="export-env">' + T.exportEnvJson + '</button>'
            : '<div class="toolbar-group">' +
                '<button class="btn btn-sm' + (state.compareLayout === "flip" ? " active" : "") + '" data-action="set-clayout" data-val="flip">' + T.compareFlip + '</button>' +
                '<button class="btn btn-sm' + (state.compareLayout === "side" ? " active" : "") + '" data-action="set-clayout" data-val="side">' + T.compareSide + '</button>' +
                '<button class="btn btn-sm' + (state.compareLayout === "stacked" ? " active" : "") + '" data-action="set-clayout" data-val="stacked">' + T.compareStacked + '</button>' +
              '</div>' +
              '<button class="btn btn-sm' + (state.compareFocusDelta ? " active" : "") + '" data-action="toggle-focus-delta" title="Dim unchanged nodes and edges">' + T.compareFocusDelta + '</button>' +
              zoomCluster +
              '<div class="row" style="gap:5px;">' +
                exportSvgPngCluster +
                '<button class="btn btn-sm" data-action="export-diff">' + T.exportDiffJson + '</button>' +
                '<button class="btn btn-sm" data-action="copy-adr-prompt">' + T.copyAdrPrompt + '</button>' +
              '</div>'
          ) +
        '</div>' +
      '</div>';

      if (state.compareMode && ENV_KEYS.length > 1) {
        const cmp = buildComparePayload();
        const diff = cmp.diff;
        const viewAObj = cmp.viewAKey ? (getView(SPEC, cmp.viewAKey) || { nodes: [] }) : { nodes: [] };
        const viewBObj = cmp.viewBKey ? (getView(SPEC, cmp.viewBKey) || { nodes: [] }) : { nodes: [] };
        const tagsA = {};
        const tagsB = {};
        for (const n of diff.removedNodes) tagsA[n.id] = "REMOVED";
        for (const n of diff.addedNodes) tagsB[n.id] = "NEW";
        for (const n of diff.changedNodes) { tagsA[n.id] = "CHANGED"; tagsB[n.id] = "CHANGED"; }

        const edgeTagsA = {};
        const edgeTagsB = {};
        for (const e of diff.removedEdges) edgeTagsA[e.from + "->" + e.to] = "REMOVED";
        for (const e of diff.addedEdges) edgeTagsB[e.from + "->" + e.to] = "NEW";
        for (const e of diff.changedEdges) {
          edgeTagsA[e.from + "->" + e.to] = "CHANGED";
          edgeTagsB[e.from + "->" + e.to] = "CHANGED";
        }

        const labelById = new Map();
        for (const n of viewAObj.nodes || []) labelById.set(n.id, n.label);
        for (const n of viewBObj.nodes || []) labelById.set(n.id, n.label);
        const resolveLabel = (id) => labelById.get(id) || id;

        const summaryA = '<span class="xs mono muted nowrap">' + cmp.fromCount + ' ' + T.kpiNodes.toLowerCase() +
          (diff.summary.removedNodes ? ' · <span style="color:var(--diff-del);">−' + diff.summary.removedNodes + '</span>' : '') +
          (diff.summary.changedNodes ? ' · <span style="color:var(--diff-mod);">Δ' + diff.summary.changedNodes + '</span>' : '') + '</span>';
        const summaryB = '<span class="xs mono muted nowrap">' + cmp.toCount + ' ' + T.kpiNodes.toLowerCase() +
          (diff.summary.addedNodes ? ' · <span style="color:var(--diff-add);">+' + diff.summary.addedNodes + '</span>' : '') +
          (diff.summary.changedNodes ? ' · <span style="color:var(--diff-mod);">Δ' + diff.summary.changedNodes + '</span>' : '') + '</span>';

        const compareBreadcrumbHtml = cmp.isInternalCompare
          ? '<div class="breadcrumb-bar">' +
              '<div class="row" style="gap:8px;min-width:0;">' +
                '<button class="btn btn-sm" data-action="compare-drill-up">← ' + T.backToCompare + '</button>' +
                '<span class="xs muted">' + T.modeCompare + '</span>' +
                '<span class="xs muted">/</span>' +
                '<span class="xs semibold">' + esc(cmp.parentLabel) + ' Internals</span>' +
                '<span class="badge badge-neutral mono" style="font-size:10px;padding:1px 6px;">' + esc(cmp.level) + '</span>' +
              '</div>' +
              '<span class="xs mono muted">' + esc(cmp.fromSlug) + ' ⇄ ' + esc(cmp.toSlug) + '</span>' +
            '</div>'
          : "";

        const renderCompareViewport = (vKey, side, layout, tight, tags, eTags, uid) => {
          if (!vKey) {
            return '<div class="empty-compare-pane"><span class="badge badge-neutral">' + esc(side) + '</span><span class="xs">' + esc(T.noChildView) + '</span></div>';
          }
          return renderTopologySvg(vKey, {
            isCompare: true,
            compareSide: side,
            compareLayout: layout,
            tightViewBox: tight,
            focusDelta: state.compareFocusDelta,
            diffTags: tags,
            diffEdgeTags: eTags,
            internalDiffs: cmp.isInternalCompare ? null : cmp.internalDiffs,
            zoom: state.zoom,
            uid,
          });
        };

        let canvasHtml = "";
        if (state.compareLayout === "flip") {
          const showingA = state.compareFlipSide === "A";
          const activeKey = showingA ? cmp.viewAKey : cmp.viewBKey;
          canvasHtml = '<div class="canvas-wrap">' +
            '<div class="canvas-header">' +
              '<div class="row" style="gap:6px;">' +
                '<div class="toolbar-group">' +
                  '<button class="btn btn-sm' + (showingA ? " active" : "") + '" data-action="set-flip" data-val="A">A · ' + esc(cmp.fromName) + '</button>' +
                  '<button class="btn btn-sm' + (!showingA ? " active" : "") + '" data-action="set-flip" data-val="B">B · ' + esc(cmp.toName) + '</button>' +
                '</div>' +
              '</div>' +
              '<span class="xs mono muted">' +
                '<span style="color:var(--diff-add);">+' + diff.summary.addedNodes + '</span> / ' +
                '<span style="color:var(--diff-del);">−' + diff.summary.removedNodes + '</span> / ' +
                '<span style="color:var(--diff-mod);">Δ' + diff.summary.changedNodes + '</span>' +
              '</span>' +
            '</div>' +
            '<div class="canvas-viewport">' + renderCompareViewport(
              activeKey,
              showingA ? "A" : "B",
              "flip",
              false,
              showingA ? tagsA : tagsB,
              showingA ? edgeTagsA : edgeTagsB,
              "flip-" + (activeKey || (showingA ? "empty-a" : "empty-b")),
            ) + '</div>' +
          '</div>';
        } else {
          const isSide = state.compareLayout === "side";
          const cls = isSide ? "grid-compare-side" : "col";
          canvasHtml = '<div class="' + cls + '">' +
            '<div class="canvas-wrap">' +
              '<div class="canvas-header">' +
                '<div class="row truncate" style="gap:7px;flex-wrap:nowrap;min-width:0;"><span class="cmp-pill">A</span><span class="semibold xs truncate">' + esc(cmp.fromName) + '</span></div>' +
                summaryA +
              '</div>' +
              '<div class="canvas-viewport">' + renderCompareViewport(cmp.viewAKey, "A", state.compareLayout, isSide, tagsA, edgeTagsA, "cmp-a") + '</div>' +
            '</div>' +
            '<div class="canvas-wrap">' +
              '<div class="canvas-header">' +
                '<div class="row truncate" style="gap:7px;flex-wrap:nowrap;min-width:0;"><span class="cmp-pill">B</span><span class="semibold xs truncate">' + esc(cmp.toName) + '</span></div>' +
                summaryB +
              '</div>' +
              '<div class="canvas-viewport">' + renderCompareViewport(cmp.viewBKey, "B", state.compareLayout, isSide, tagsB, edgeTagsB, "cmp-b") + '</div>' +
            '</div>' +
          '</div>';
        }

        const FIELD_PRIORITY = { label: 1, sub: 2, badge: 3, scaling: 4, tech: 5, role: 6 };
        const FIELD_NAMES = LOCALE === "es"
          ? { label: "nombre", sub: "detalle", badge: "etiqueta", scaling: "escala", tech: "stack", role: "rol", external: "externo" }
          : { label: "name", sub: "detail", badge: "tag", scaling: "scale", tech: "stack", role: "role", external: "external" };
        const truncDelta = (s, n = 28) => {
          const str = String(s || "").trim();
          return str.length > n ? str.slice(0, n - 1) + "…" : str;
        };

        const lifecycleRows =
          diff.addedNodes.map((n) =>
            '<div class="diff-row" data-diff-node="' + esc(n.id) + '">' +
              '<span class="diff-gutter diff-gutter-add">+</span>' +
              '<div class="col" style="gap:1px;min-width:0;flex:1;">' +
                '<span class="xs semibold">' + esc(n.label) + (n.external ? ' <span class="badge badge-neutral mono" style="font-size:9px;padding:0 5px;">EXT</span>' : '') + '</span>' +
                '<span class="xs muted truncate">' + esc(n.sub || n.role || "") + '</span>' +
              '</div>' +
            '</div>'
          ).join("") +
          diff.removedNodes.map((n) =>
            '<div class="diff-row" data-diff-node="' + esc(n.id) + '">' +
              '<span class="diff-gutter diff-gutter-del">−</span>' +
              '<div class="col" style="gap:1px;min-width:0;flex:1;">' +
                '<span class="xs semibold">' + esc(n.label) + (n.external ? ' <span class="badge badge-neutral mono" style="font-size:9px;padding:0 5px;">EXT</span>' : '') + '</span>' +
                '<span class="xs muted truncate">' + esc(n.sub || n.role || "") + '</span>' +
              '</div>' +
            '</div>'
          ).join("");

        const seenModifiedIds = new Set();
        const renderInternalDiffBtn = (nid) => {
          if (cmp.isInternalCompare || !cmp.internalDiffs || !cmp.internalDiffs[nid]) return "";
          const idiff = cmp.internalDiffs[nid];
          const tot = idiff.summary ? idiff.summary.totalChanges : 0;
          return '<div style="margin-top:3px;"><button class="btn btn-sm" data-action="compare-drill" data-from-view="' + esc(idiff.fromViewId || "") + '" data-to-view="' + esc(idiff.toViewId || "") + '" data-node="' + esc(nid) + '">' + esc(T.compareInternals(tot)) + '</button></div>';
        };

        const modifiedRows = diff.changedNodes.map((c) => {
          seenModifiedIds.add(c.id);
          const statusChanged = c.statusFrom && c.statusTo && c.statusFrom !== c.statusTo;
          const statusPill = statusChanged
            ? '<span class="badge ' + (c.statusTo === "ok" ? "badge-ok" : c.statusTo === "critical" ? "badge-critical" : "badge-warn") + '" style="font-size:10px;padding:1px 6px;">' + esc(c.statusFrom) + ' → ' + esc(c.statusTo) + '</span>'
            : "";
          const propChanges = (c.changes || [])
            .filter((ch) => ch.field !== "status")
            .sort((a, b) => (FIELD_PRIORITY[a.field] || 9) - (FIELD_PRIORITY[b.field] || 9))
            .slice(0, 3);
          const propLines = propChanges.map((ch) =>
            '<div class="diff-delta-line">' +
              '<span class="diff-key">' + esc(FIELD_NAMES[ch.field] || ch.field) + ':</span>' +
              (ch.from ? '<span class="diff-old">' + esc(truncDelta(ch.from, 24)) + '</span><span class="muted">→</span>' : '') +
              '<span class="diff-new">' + esc(truncDelta(ch.to || "—", 28)) + '</span>' +
            '</div>'
          ).join("");
          return '<div class="diff-row" data-diff-node="' + esc(c.id) + '">' +
            '<span class="diff-gutter diff-gutter-mod">Δ</span>' +
            '<div class="col" style="gap:3px;min-width:0;flex:1;">' +
              '<div class="row-between" style="gap:6px;"><span class="xs semibold">' + esc(c.label) + '</span>' + statusPill + '</div>' +
              propLines +
              renderInternalDiffBtn(c.id) +
            '</div>' +
          '</div>';
        }).join("") + Object.entries(cmp.internalDiffs || {}).filter(([nid]) => !seenModifiedIds.has(nid)).map(([nid, idiff]) => {
          const tot = idiff.summary ? idiff.summary.totalChanges : 0;
          return '<div class="diff-row" data-diff-node="' + esc(nid) + '">' +
            '<span class="diff-gutter diff-gutter-mod">⊞</span>' +
            '<div class="col" style="gap:3px;min-width:0;flex:1;">' +
              '<span class="xs semibold">' + esc(resolveLabel(nid)) + '</span>' +
              '<div class="xs muted">L3 internals: +' + idiff.summary.addedNodes + ' / −' + idiff.summary.removedNodes + ' / Δ' + idiff.summary.changedNodes + '</div>' +
              renderInternalDiffBtn(nid) +
            '</div>' +
          '</div>';
        }).join("");

        const edgeRows =
          diff.addedEdges.map((e) =>
            '<div class="diff-row" data-diff-edge="' + esc(e.from + "->" + e.to) + '">' +
              '<span class="diff-gutter diff-gutter-add">+</span>' +
              '<div class="col" style="gap:2px;min-width:0;flex:1;">' +
                '<span class="xs semibold">' + esc(resolveLabel(e.from)) + ' → ' + esc(resolveLabel(e.to)) + '</span>' +
                (e.label ? '<div><span class="diff-code-chip">' + esc(e.label) + '</span></div>' : '') +
              '</div>' +
            '</div>'
          ).join("") +
          diff.removedEdges.map((e) =>
            '<div class="diff-row" data-diff-edge="' + esc(e.from + "->" + e.to) + '">' +
              '<span class="diff-gutter diff-gutter-del">−</span>' +
              '<div class="col" style="gap:2px;min-width:0;flex:1;">' +
                '<span class="xs semibold">' + esc(resolveLabel(e.from)) + ' → ' + esc(resolveLabel(e.to)) + '</span>' +
                (e.label ? '<div><span class="diff-code-chip">' + esc(e.label) + '</span></div>' : '') +
              '</div>' +
            '</div>'
          ).join("") +
          diff.changedEdges.map((e) =>
            '<div class="diff-row" data-diff-edge="' + esc(e.from + "->" + e.to) + '">' +
              '<span class="diff-gutter diff-gutter-mod">Δ</span>' +
              '<div class="col" style="gap:2px;min-width:0;flex:1;">' +
                '<span class="xs semibold">' + esc(resolveLabel(e.from)) + ' → ' + esc(resolveLabel(e.to)) + '</span>' +
                '<div class="diff-delta-line"><span class="diff-old">' + esc(e.labelFrom || "—") + '</span><span class="muted">→</span><span class="diff-new">' + esc(e.labelTo || "—") + '</span></div>' +
              '</div>' +
            '</div>'
          ).join("");

        const rationaleHtml = !cmp.isInternalCompare && (diff.decisionRationale || []).length
          ? '<div class="card col"><div class="semibold">' + T.rationaleTitle + '</div>' +
            diff.decisionRationale.map((r) =>
              '<div class="subcard col" style="gap:6px;">' +
                '<div class="row-between"><span class="bold">' + esc(r.decision) + '</span><span class="badge badge-neutral">' + esc(r.id) + '</span></div>' +
                '<div class="xs muted">' + T.whyDecision + '</div>' +
                '<ul class="sm" style="margin:0 0 4px 18px;">' + (r.why || []).map((w) => '<li>' + esc(w) + '</li>').join("") + '</ul>' +
                (r.hybridNuance ? '<div class="status-strip" style="--strip-accent:var(--success);"><span class="dot" style="background:var(--success);"></span><div><strong>' + T.hybridNuance + '</strong> ' + esc(r.hybridNuance) + '</div></div>' : '') +
                ((r.tradeoffsAndCaveats || []).length ? '<div class="xs muted">' + T.tradeoffs + '</div><ul class="xs muted" style="margin:0 0 0 18px;">' + r.tradeoffsAndCaveats.map((c) => '<li>' + esc(c) + '</li>').join("") + '</ul>' : '') +
              '</div>'
            ).join("") + '</div>'
          : '';

        return topBar + compareBreadcrumbHtml + canvasHtml +
          '<div class="card col" style="gap:10px;">' +
            '<div class="row-between">' +
              '<div class="row" style="gap:8px;"><span class="bold">' + T.diffTitle + (cmp.isInternalCompare ? ' (' + esc(cmp.level) + ')' : '') + '</span><span class="xs mono muted">' + esc(cmp.fromSlug) + ' → ' + esc(cmp.toSlug) + '</span></div>' +
              '<div class="row xs mono" style="gap:10px;">' +
                '<span style="color:var(--diff-add);">+' + diff.summary.addedNodes + (LOCALE === "es" ? ' nuevos</span>' : ' added</span>') +
                '<span style="color:var(--diff-del);">−' + diff.summary.removedNodes + (LOCALE === "es" ? ' eliminados</span>' : ' removed</span>') +
                '<span style="color:var(--diff-mod);">Δ ' + diff.summary.changedNodes + (LOCALE === "es" ? ' modificados</span>' : ' modified</span>') +
              '</div>' +
            '</div>' +
            '<div class="grid-3">' +
              '<div class="subcard col" style="gap:4px;"><div class="row-between" style="margin-bottom:4px;"><span class="semibold sm">' + T.addedNodes + '</span><span class="xs mono muted">+' + diff.addedNodes.length + ' / −' + diff.removedNodes.length + '</span></div>' +
                (lifecycleRows || '<div class="xs muted">' + T.noChanges + '</div>') +
              '</div>' +
              '<div class="subcard col" style="gap:4px;"><div class="row-between" style="margin-bottom:4px;"><span class="semibold sm">' + T.changedNodes + '</span><span class="xs mono muted">Δ ' + diff.changedNodes.length + '</span></div>' +
                (modifiedRows || '<div class="xs muted">' + T.noChanges + '</div>') +
              '</div>' +
              '<div class="subcard col" style="gap:4px;"><div class="row-between" style="margin-bottom:4px;"><span class="semibold sm">' + T.edgeChanges + '</span><span class="xs mono muted">+' + diff.addedEdges.length + ' / −' + diff.removedEdges.length + ' / Δ' + diff.changedEdges.length + '</span></div>' +
                (edgeRows || '<div class="xs muted">' + T.noChanges + '</div>') +
              '</div>' +
            '</div>' +
          '</div>' + rationaleHtml;
      }

      // Single Environment / Drilled-In Child View
      const breadcrumbHtml = isDrilledIn && internalsInfo && internalsInfo.found
        ? '<div class="breadcrumb-bar">' +
            '<div class="row" style="gap:6px;min-width:0;">' +
              '<button class="btn btn-sm" data-action="drill-up" title="' + T.back + ' (Esc)">← ' + T.back + '</button>' +
              (internalsInfo.breadcrumbs || []).map((b, idx, arr) => {
                const isLast = idx === arr.length - 1;
                const sep = idx > 0 ? '<span class="xs muted">/</span>' : '';
                if (isLast) {
                  return sep + '<span class="xs semibold">' + esc(b.label) + '</span><span class="badge badge-neutral mono" style="font-size:10px;padding:1px 6px;">' + esc(b.level || "L3") + '</span>';
                }
                return sep + '<button class="crumb-btn" data-action="drill-crumb" data-kind="' + esc(b.kind) + '" data-view="' + esc(b.viewId) + '">' + esc(b.label) + '</button>';
              }).join("") +
            '</div>' +
            '<span class="xs muted mono">Esc</span>' +
          '</div>'
        : '';

      const stripAccent = (activeView.bannerTone === "critical" || activeView.bannerTone === "error") ? "var(--error)" : activeView.bannerTone === "ok" ? "var(--success)" : "var(--warning)";
      const statusStrip = isBlastActive
        ? '<div class="status-strip" style="--strip-accent:var(--error);justify-content:space-between;">' +
            '<div class="row" style="gap:9px;min-width:0;flex:1;">' +
              '<span class="dot" style="background:var(--error);"></span>' +
              '<div><strong>' + esc(T.blastBannerTitle(blastResult.origin.label)) + '</strong> — ' +
              esc(T.blastBannerDetail(blastResult.summary.directCount, blastResult.summary.transitiveCount, blastResult.summary.findingCount)) + '</div>' +
            '</div>' +
            '<button class="btn btn-sm" data-action="exit-blast">' + esc(T.exitEsc) + '</button>' +
          '</div>'
        : (activeView.bannerText
          ? '<div class="status-strip" style="--strip-accent:' + stripAccent + ';"><span class="dot" style="background:' + stripAccent + ';"></span><div><strong>' + esc(activeView.title || activeView.name || currentViewKey) + '</strong> — ' + esc(activeView.bannerText) + '</div></div>'
          : '');

      const walkthroughByKey = new Map(walkthroughList.map((w) => [w.key, w]));
      const flowBar = '<div class="row-between">' +
        '<div class="row" style="gap:8px;">' +
          '<div class="row" style="gap:5px;"><span class="xs muted">' + T.flowLabel + ':</span>' +
            '<div class="toolbar-group">' +
              baseFlowKeys.map((fk) => {
                const wtMeta = walkthroughByKey.get(fk);
                const lbl = (SPEC.flowLabels && SPEC.flowLabels[fk]) || fk;
                return '<button class="btn btn-sm' + (state.flow === fk ? " active" : "") + '" data-action="set-flow" data-val="' + esc(fk) + '">' + esc(lbl) + (wtMeta ? ' <span class="mono muted" style="font-size:10px;">' + wtMeta.stepCount + '</span>' : '') + '</button>';
              }).join("") +
            '</div>' +
          '</div>' +
          (extraWalkthroughs.length
            ? '<div class="row" style="gap:5px;"><span class="xs muted">' + T.walkthroughLabel + ':</span>' +
                '<div class="toolbar-group">' +
                  extraWalkthroughs.map((w) =>
                    '<button class="btn btn-sm' + (state.flow === w.key ? " active" : "") + '" data-action="set-flow" data-val="' + esc(w.key) + '" title="' + esc(w.title) + '">' +
                      esc(shortFlowStepLabel(w.key, SPEC.flowSteps && SPEC.flowSteps[w.key])) +
                      ' <span class="mono muted" style="font-size:10px;">' + w.stepCount + '</span>' +
                    '</button>'
                  ).join("") +
                '</div>' +
              '</div>'
            : '') +
        '</div>' +
        '<div class="row xs muted" style="gap:8px;">' +
          '<button class="btn btn-sm" data-action="toggle-labels">' + T.labelsLabel + ': ' + (state.labelMode === "all" ? T.labelsAll : T.labelsCompact) + '</button>' +
          '<button class="btn btn-sm' + (isBlastActive ? ' btn-danger' : '') + '" data-action="toggle-blast"' + (!node ? ' disabled' : '') + ' title="' + esc(T.blastToggleHint) + '">' +
            '<span class="dot" style="background:' + (isBlastActive ? 'var(--error)' : 'var(--muted-foreground)') + ';"></span>' +
            esc(T.blastRadius) +
          '</button>' +
          '<span class="row" style="gap:4px;"><span class="dot" style="background:var(--success);"></span>' + T.legendOk + '</span>' +
          '<span class="row" style="gap:4px;"><span class="dot" style="background:var(--warning);"></span>' + T.legendWarn + '</span>' +
          '<span class="row" style="gap:4px;"><span class="dot" style="background:var(--error);"></span>' + T.legendCritical + '</span>' +
        '</div>' +
      '</div>';

      let playbackBar = "";
      if (activeWalkthrough.found && activeWalkthrough.steps.length > 0) {
        const totalSteps = activeWalkthrough.steps.length;
        const stepDots = activeWalkthrough.steps.map((s) =>
          '<button class="step-dot' + (state.activeFlowStep === s.step ? ' active' : '') + '" data-action="set-flow-step" data-val="' + s.step + '" title="Step ' + s.step + ' (' + esc(s.viewLevel) + '): ' + esc(s.label) + '">' + s.step + '</button>'
        ).join("");
        const jumpBtn = activeStepObj && activeStepObj.viewId !== currentViewKey
          ? '<button class="btn btn-sm btn-primary" data-action="jump-flow-step">' + esc(T.jumpToView(activeStepObj.viewLevel || "L3")) + '</button>'
          : "";
        const detailHtml = activeStepObj
          ? '<div class="row" style="gap:7px;min-width:0;flex:1;">' +
              '<span class="badge badge-neutral mono" style="font-size:10px;padding:1px 6px;">' + esc(activeStepObj.viewLevel || "L2") + '</span>' +
              '<span class="xs"><strong style="color:var(--foreground);">' + esc(activeStepObj.fromLabel) + ' → ' + esc(activeStepObj.toLabel) + '</strong>' +
              (activeStepObj.label ? ' · <span class="semibold">' + esc(activeStepObj.label) + '</span>' : '') +
              (activeStepObj.note ? ' <span class="muted">— ' + esc(activeStepObj.note) + '</span>' : '') + '</span>' +
            '</div>'
          : '<div class="row" style="gap:8px;min-width:0;flex:1;">' +
              '<span class="xs semibold">' + esc(activeWalkthrough.title) + '</span>' +
              '<div class="row" style="gap:4px;">' + stepDots + '</div>' +
            '</div>';
        playbackBar = '<div class="flow-playback-bar">' +
          '<div class="row" style="gap:6px;">' +
            '<button class="btn btn-sm' + (state.activeFlowStep === 0 ? ' active' : '') + '" data-action="set-flow-step" data-val="0">' + T.allSteps + '</button>' +
            '<div class="toolbar-group">' +
              '<button class="btn btn-sm btn-icon" data-action="step-flow-prev" title="Previous step (←)">◀</button>' +
              '<span class="xs mono semibold" style="padding:0 7px;">' + (state.activeFlowStep > 0 ? esc(T.stepOf(state.activeFlowStep, totalSteps)) : (totalSteps + (LOCALE === "es" ? " pasos" : " steps"))) + '</span>' +
              '<button class="btn btn-sm btn-icon" data-action="step-flow-next" title="Next step (→)">▶</button>' +
            '</div>' +
          '</div>' +
          detailHtml +
          jumpBtn +
        '</div>';
      }

      const nodeChildCount = node && node.childViewId && SPEC.views && SPEC.views[node.childViewId]
        ? (SPEC.views[node.childViewId].nodes || []).filter((x) => !x.external).length
        : 0;
      const drillBtnHtml = node && node.childViewId && SPEC.views && SPEC.views[node.childViewId]
        ? '<button class="btn btn-primary" style="justify-content:center;width:100%;" data-action="drill-into" data-val="' + esc(node.childViewId) + '">' + esc(T.openInternals(nodeChildCount)) + '</button>'
        : '';
      const blastCtaHtml = node
        ? (isBlastActive && blastResult.origin.id === node.id
          ? '<button class="btn btn-danger" style="justify-content:center;width:100%;" data-action="exit-blast">' + esc(T.exitBlastRadius) + '</button>'
          : '<button class="btn" style="justify-content:center;width:100%;" data-action="simulate-blast" data-val="' + esc(node.id) + '">' +
              '<span class="dot" style="background:var(--error);"></span>' + esc(T.simulateFailure) +
            '</button>')
        : '';

      const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
      const nodeLabelById = new Map((activeView.nodes || []).map((n) => [n.id, n.label]));

      let blastPanelHtml = "";
      if (isBlastActive) {
        const bSev = String(blastResult.summary.severity || "medium").toLowerCase();
        const bSevCls = bSev === "critical" ? "badge-critical" : bSev === "high" ? "badge-high" : bSev === "medium" ? "badge-medium" : "badge-low";
        const sortedBlastFindings = [...(blastResult.linkedFindings || [])].sort(
          (a, b) => (SEV_RANK[a.sev] ?? 9) - (SEV_RANK[b.sev] ?? 9)
        );
        const ownerLabel = row => row.owner === "no owner recorded" ? T.blastNoOwner : row.owner;
        const hopDetails = row => {
          const ref = row.evidence || row.reference;
          const location = ref ? ref.file + ":" + ref.line : "";
          const heading = row.inferred ? [T.blastInferred, location].filter(Boolean).join(" · ") : location;
          const detail = row.inferred ? esc(row.reason)
            : '<pre>' + esc(row.evidence.excerpt) + '</pre>' + esc(row.evidence.limitation);
          return '<details class="blast-evidence xs"><summary>' + esc(heading) + '</summary>' +
            '<div class="mono">' + esc(row.edge.from) + ' → ' + esc(row.edge.to) + '</div>' + detail +
            '<div>' + esc(ownerLabel(row)) + ' · ' + esc(T.blastLinkedFindings) + ' (' + row.findings.length + ')</div></details>';
        };
        const directPills = (blastResult.directImpacted || []).length
          ? blastResult.directImpacted.map((d) =>
              '<button class="blast-pill blast-pill-direct" data-action="focus-blast-node" data-val="' + esc(d.id) + '" title="' + esc(T.blastClickToPivot) + '">' +
                '<div class="col" style="gap:1px;min-width:0;flex:1;">' +
                  '<span class="xs semibold truncate">' + esc(d.label) + '</span>' +
                  (d.edgeLabel ? '<span class="xs mono muted truncate">' + esc(d.edgeLabel) + '</span>' : '') +
                '</div>' +
                '<span class="badge badge-warn mono" style="font-size:9.5px;padding:1px 6px;">' + (d.direction === "upstream" ? '↑ ' + esc(T.blastDirectionUp) : '↓ ' + esc(T.blastDirectionDown)) + '</span>' +
              '</button>' + hopDetails(d)
            ).join("")
          : '<div class="xs muted">' + esc(T.blastNoDirect) + '</div>';

        const transPills = (blastResult.transitiveImpacted || []).length
          ? blastResult.transitiveImpacted.map((tr) =>
              '<button class="blast-pill blast-pill-trans" data-action="focus-blast-node" data-val="' + esc(tr.id) + '" title="' + esc(T.blastClickToPivot) + '">' +
                '<div class="col" style="gap:1px;min-width:0;flex:1;">' +
                  '<span class="xs semibold truncate">' + esc(tr.label) + '</span>' +
                  (tr.via ? '<span class="xs muted truncate">' + esc(T.blastVia) + ' ' + esc(nodeLabelById.get(tr.via) || tr.via) + '</span>' : '') +
                '</div>' +
                '<span class="badge badge-neutral mono" style="font-size:9.5px;padding:1px 6px;">HOP ' + esc(tr.hop || 2) + '</span>' +
              '</button>' + hopDetails(tr)
            ).join("")
          : '<div class="xs muted">' + esc(T.blastNoTransitive) + '</div>';

        const childImpactHtml = (blastResult.childViewImpacts || []).length
          ? '<div class="col" style="gap:5px;">' +
              '<div class="xs semibold muted">' + esc(T.blastChildViews) + ' (' + blastResult.childViewImpacts.length + ')</div>' +
              blastResult.childViewImpacts.map((cv) =>
                '<button class="btn btn-sm" style="justify-content:space-between;width:100%;" data-action="drill-into" data-val="' + esc(cv.viewId) + '">' +
                  '<span class="semibold truncate">⊞ ' + esc(cv.label) + '</span>' +
                  '<span class="xs mono muted nowrap">' + esc(T.blastInternalsCount(cv.internalCount)) + ' →</span>' +
                '</button>'
              ).join("") +
            '</div>'
          : '';

        const blastFindingsHtml = '<div class="col" style="gap:6px;">' +
          '<div class="xs semibold muted">' + esc(T.blastLinkedFindings) + ' (' + sortedBlastFindings.length + ')</div>' +
          (sortedBlastFindings.length
            ? sortedBlastFindings.map((f) =>
                '<div class="subcard col" style="gap:4px;">' +
                  '<div class="row-between"><span class="badge badge-' + esc(f.sev) + '">' + esc(f.id) + ' · ' + esc(f.sev) + '</span><span class="xs muted">' + esc(f.category) + '</span></div>' +
                  '<div class="xs bold">' + esc(f.title) + '</div>' +
                  '<div class="xs muted">' + esc(f.assessment?.check || f.fix) + '</div>' +
                '</div>'
              ).join("")
            : '<div class="xs muted">' + esc(T.noFindings) + '</div>') +
        '</div>';

        blastPanelHtml =
          '<div class="subcard col" style="gap:6px;border-left:2.5px solid var(--error);">' +
            '<div class="row-between">' +
              '<span class="xs semibold muted">' + esc(T.blastOriginStatus) + '</span>' +
              '<div class="row" style="gap:5px;">' +
                '<span class="badge badge-critical mono">' + esc(T.blastDownBadge) + '</span>' +
                '<span class="badge ' + bSevCls + ' mono">' + esc(bSev.toUpperCase()) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="xs">' + esc(ownerLabel(blastResult.origin)) + '</div>' +
            '<div class="row xs mono muted" style="gap:10px;">' +
              '<span><strong>' + blastResult.summary.directCount + '</strong> hop 1</span>' +
              '<span><strong>' + blastResult.summary.transitiveCount + '</strong> hop 2+</span>' +
            '</div>' +
            '<div class="xs muted">' + esc(T.blastUnverified) + ' · ' + blastResult.summary.notVerifiedCount + '</div>' +
            '<div class="xs muted">' + esc(T.blastModel) + '</div>' +
          '</div>' +
          '<div class="col" style="gap:5px;"><div class="xs semibold muted">' + esc(T.blastDirectTitle) + ' (' + blastResult.summary.directCount + ')</div>' + directPills + '</div>' +
          '<div class="col" style="gap:5px;"><div class="xs semibold muted">' + esc(T.blastTransitiveTitle) + ' (' + blastResult.summary.transitiveCount + ')</div>' + transPills + '</div>' +
          childImpactHtml +
          blastFindingsHtml;
      }

      const inspectorHtml = node
        ? '<aside class="card col' + (overview ? ' build-inspector' : '') + '" style="gap:10px;">' +
            '<div class="row-between"><div><div class="bold" style="font-size:15px;">' + esc(node.label) + '</div><div class="xs muted">' + esc(node.sub || "") + '</div></div>' +
              '<div class="row" style="gap:5px;">' +
                (node.external ? '<span class="badge badge-neutral mono">EXT</span>' : '') +
                (isBlastActive && blastResult.origin.id === node.id
                  ? '<span class="badge badge-critical mono">' + esc(T.blastDownBadge) + '</span>'
                  : '<span class="badge badge-' + esc(node.status) + '">' + esc(node.status.toUpperCase()) + '</span>') +
              '</div></div>' +
            drillBtnHtml +
            blastCtaHtml +
            (isBlastActive
              ? blastPanelHtml
              : '<div class="subcard col" style="gap:6px;">' +
                  '<div class="xs"><span class="muted">' + T.inspectorRole + ':</span> ' + esc(node.role) + '</div>' +
                  '<div class="xs"><span class="muted">' + T.inspectorTech + ':</span> ' + esc(node.tech) + '</div>' +
                  '<div class="xs"><span class="muted">' + T.inspectorScaling + ':</span> ' + esc(node.scaling) + '</div>' +
                '</div>' +
                '<div class="col" style="gap:4px;"><div class="xs semibold muted">' + T.inspectorNotes + '</div><div class="sm">' + esc(node.notes) + '</div></div>' +
                '<div class="col" style="gap:4px;"><div class="xs semibold muted">' + T.inspectorFiles + '</div>' +
                  (node.files || []).map((f) => '<code class="xs" style="display:block;word-break:break-all;">' + esc(f) + '</code>').join("") +
                '</div>' +
                '<div class="col" style="gap:6px;"><div class="xs semibold muted">' + T.inspectorFindings + ' (' + linkedFindings.length + ')</div>' +
                  (linkedFindings.length
                    ? linkedFindings.map((f) => {
                        const evLine = f.evidence && f.evidence.kind === "present"
                          ? '<code class="xs" style="display:block;color:var(--code-foreground);">' + esc(f.evidence.file + ":" + f.evidence.line) + '</code>' + (f.evidence.detail ? '<div class="xs muted">' + esc(f.evidence.detail) + '</div>' : '')
                          : f.evidence && f.evidence.kind === "absent"
                            ? '<div class="xs mono muted">' + esc(f.file || f.evidence.file || (LOCALE === "es" ? "Proyecto" : "Project scope")) + ' · absent (' + esc(String(f.evidence.scope?.fileCount ?? 0)) + ' files)</div>'
                            : '<code class="xs muted">' + esc(f.file) + '</code>';
                        return '<div class="subcard col" style="gap:4px;"><div class="row-between"><span class="badge badge-' + esc(f.sev) + '">' + esc(f.id) + ' · ' + esc(f.sev) + '</span><span class="xs muted">' + esc(f.category) + '</span></div><div class="xs bold">' + esc(f.title) + '</div>' + evLine + '<div class="xs muted">' + esc(f.assessment?.check || f.fix) + '</div></div>';
                      }).join("")
                    : '<div class="xs muted">' + T.noFindings + '</div>') +
                '</div>') +
          '</aside>'
        : overview ? '<aside class="card col build-inspector"><strong>' + esc(overview.focus.path) + '</strong>' +
            '<span class="sm muted">' + overview.focus.count + (LOCALE === "es" ? ' módulos · ' : ' modules · ') +
            overview.focus.sources + (LOCALE === "es" ? ' fuentes' : ' sources') + '</span></aside>'
          : '<aside class="card xs muted">' + T.inspectorHint + '</aside>';

      const hasDrillables = (activeView.nodes || []).some((n) => n.childViewId && SPEC.views && SPEC.views[n.childViewId]);
      const footerLeft = isBlastActive
        ? T.blastClickToPivot
        : (activeWalkthrough.found
          ? activeWalkthrough.description
          : ((SPEC.flowDescriptions && SPEC.flowDescriptions[state.flow]) || (hasDrillables ? T.doubleClickHint : T.inspectorHint)));
      const footerRight = isDrilledIn && internalsInfo && internalsInfo.found
        ? (internalsInfo.internalNodes.length + (LOCALE === "es" ? ' internos · ' : ' internal · ') + internalsInfo.boundaryNodes.length + (LOCALE === "es" ? ' externos · ' : ' boundary · ') + internalsInfo.edges.length + (LOCALE === "es" ? ' enlaces' : ' edges'))
        : ((activeView.nodes || []).length + (LOCALE === "es" ? ' nodos · ' : ' nodes · ') + (activeView.edges || []).length + (LOCALE === "es" ? ' enlaces' : ' edges'));

      let scanChangesHtml = "";
      if (SPEC.changesSincePrevious && typeof SPEC.changesSincePrevious === "object") {
        const sc = SPEC.changesSincePrevious;
        const sm = sc.summary || {};
        const prevSha = sc.previousMeta?.commitSha ? String(sc.previousMeta.commitSha).slice(0, 7) : "prev";
        const currSha = sc.currentMeta?.commitSha ? String(sc.currentMeta.commitSha).slice(0, 7) : "curr";
        scanChangesHtml = '<div class="card col" style="gap:8px;">' +
          '<div class="row-between">' +
            '<div class="row" style="gap:8px;"><span class="bold">' + (LOCALE === "es" ? "Cambios Desde el Escaneo Anterior" : "Changes Since Previous Scan") + '</span><span class="xs mono muted">' + esc(prevSha) + ' → ' + esc(currSha) + '</span></div>' +
            '<div class="row xs mono" style="gap:10px;">' +
              '<span style="color:var(--diff-add);">+' + (sm.addedNodes || 0) + ' nodes</span>' +
              '<span style="color:var(--diff-del);">−' + (sm.removedNodes || 0) + ' nodes</span>' +
              '<span style="color:var(--diff-mod);">Δ' + (sm.changedNodes || 0) + ' nodes</span>' +
              '<span style="color:var(--warning-fg);">+' + (sm.newFindings || 0) + ' / −' + (sm.resolvedFindings || 0) + ' findings</span>' +
            '</div>' +
          '</div>' +
          (!sm.hasChanges
            ? '<div class="xs muted">' + (LOCALE === "es" ? "Sin cambios en nodos, enlaces o hallazgos respecto al escaneo previo." : "No node, edge, or finding changes compared to the previous scan.") + '</div>'
            : '<div class="grid-3">' +
                '<div class="subcard col" style="gap:4px;"><div class="semibold xs">' + (LOCALE === "es" ? "Nodos (+/−/Δ)" : "Nodes (+/−/Δ)") + '</div>' +
                  (sc.addedNodes || []).map((n) => '<div class="xs"><span style="color:var(--diff-add);">+</span> ' + esc(n.label) + ' <span class="mono muted">' + esc(n.id) + '</span></div>').join("") +
                  (sc.removedNodes || []).map((n) => '<div class="xs"><span style="color:var(--diff-del);">−</span> ' + esc(n.label) + ' <span class="mono muted">' + esc(n.id) + '</span></div>').join("") +
                  (sc.changedNodes || []).map((n) => '<div class="xs"><span style="color:var(--diff-mod);">Δ</span> ' + esc(n.label) + '</div>').join("") +
                '</div>' +
                '<div class="subcard col" style="gap:4px;"><div class="semibold xs">' + (LOCALE === "es" ? "Hallazgos Nuevos" : "New Findings") + '</div>' +
                  ((sc.newFindings || []).length ? sc.newFindings.map((f) => '<div class="xs"><span class="badge badge-' + esc(f.sev) + '">' + esc(f.sev) + '</span> ' + esc(f.title) + '</div>').join("") : '<div class="xs muted">—</div>') +
                '</div>' +
                '<div class="subcard col" style="gap:4px;"><div class="semibold xs">' + (LOCALE === "es" ? "Hallazgos Resueltos" : "Resolved Findings") + '</div>' +
                  ((sc.resolvedFindings || []).length ? sc.resolvedFindings.map((f) => '<div class="xs"><span class="badge badge-ok">fixed</span> ' + esc(f.title) + '</div>').join("") : '<div class="xs muted">—</div>') +
                '</div>' +
              '</div>') +
        '</div>';
      }

      return topBar +
        '<div class="grid-topo">' +
          '<div class="card col" style="gap:10px;">' + breadcrumbHtml + statusStrip + flowBar + playbackBar +
            (overview ? renderBuildNavigation(overview) : '') +
            '<div class="canvas-wrap' + (overview ? ' build-overview' : '') + '"><div class="canvas-viewport">' +
              renderTopologySvg(currentViewKey, {
                diagram: overview?.diagram,
                flow: state.flow,
                flowWalkthrough: activeWalkthrough,
                activeFlowStep: state.activeFlowStep,
                selectedNode: overview?.focus.key || state.selectedNode,
                blastResult: isBlastActive ? blastResult : null,
                labelMode: state.labelMode,
                zoom: state.zoom,
                uid: "main",
              }) +
            '</div></div>' +
            (overview ? renderBuildReferences(overview) : '') +
            '<div class="row-between xs muted"><span>' + esc(footerLeft) + '</span>' +
            '<span class="mono">' + esc(footerRight) + '</span></div>' +
          '</div>' +
          inspectorHtml +
        '</div>' + scanChangesHtml + renderOrgDependencies();
    }

    function fmtUsd(v) {
      const n = Number(v || 0);
      if (!Number.isFinite(n)) return "0";
      return Number.isInteger(n) ? String(n) : n.toFixed(2);
    }

    function renderCapResultInner(res) {
      const isOverflow = res.status === "OVERFLOW";
      const statusBadge = isOverflow ? "badge-critical" : res.status === "TIGHT" ? "badge-warn" : "badge-ok";
      const denom = Math.max(res.maxCapacity, res.totalPeak, 1);
      const limitPct = Math.min(100, Math.max(2, (res.maxCapacity / denom) * 100));
      let segHtml = '<div class="bar-fill" style="width:' + Math.min(100, (res.totalPeak / denom) * 100).toFixed(1) + '%;background:' + (res.status === "TIGHT" ? "var(--warning)" : "var(--chart-1)") + ';"></div>';
      let legendHtml = "";
      if (res.kind === "connection-pool" && res.breakdown) {
        const segs = [
          { lbl: "API ×" + res.inputs.rollingMultiplier, val: res.breakdown.apiRollingConnections || 0, color: "var(--chart-1)" },
          { lbl: "Worker ×" + res.inputs.rollingMultiplier, val: res.breakdown.workerRollingConnections || 0, color: "var(--chart-3)" },
          { lbl: "Job", val: res.breakdown.jobConnections || 0, color: "var(--chart-2)" },
        ].filter((s) => s.val > 0);
        segHtml = segs.map((s) => '<div class="bar-fill" style="width:' + ((s.val / denom) * 100).toFixed(1) + '%;background:' + s.color + ';" title="' + s.lbl + ': ' + s.val + '"></div>').join("");
        legendHtml = '<div class="row-between xs muted num" style="gap:10px;">' +
          '<div class="row" style="gap:12px;">' +
            segs.map((s) => '<span class="row" style="gap:5px;"><span class="dot" style="background:' + s.color + ';"></span>' + s.lbl + ': <strong style="color:var(--foreground);">' + s.val + '</strong></span>').join("") +
            '<span class="row" style="gap:5px;">' + (LOCALE === "es" ? "Margen:" : "Headroom:") + ' <strong style="color:' + (res.breakdown.adminHeadroom < 0 ? "var(--error)" : "var(--success)") + ';">' + res.breakdown.adminHeadroom + '</strong></span>' +
          '</div>' +
          (isOverflow ? '<span class="mono" style="color:var(--error-fg);font-size:10.5px;">' + (LOCALE === "es" ? "Límite: " : "Limit: ") + res.maxCapacity + '</span>' : '') +
        '</div>';
      }
      const limitMarker = isOverflow
        ? '<div class="bar-limit-marker" style="left:' + limitPct.toFixed(1) + '%;" title="' + (LOCALE === "es" ? "Límite de capacidad: " : "Capacity Limit: ") + res.maxCapacity + '"></div>'
        : '';
      return '<div class="row-between"><span class="semibold sm">' + T.capPeak + '</span>' +
        '<span class="badge num ' + statusBadge + '">' + (isOverflow ? 'OVERFLOW · ' : '') + res.totalPeak + ' / ' + res.maxCapacity + ' ' + esc(CM.unit) + ' (' + res.utilizationPct + '%)</span></div>' +
        '<div class="bar-track-wrap">' +
          '<div class="bar-track' + (isOverflow ? ' bar-track-overflow' : '') + '" style="gap:2px;">' + segHtml + '</div>' +
          limitMarker +
        '</div>' +
        legendHtml +
        '<div class="xs">' + esc(res.verdict) + '</div><div class="xs muted">' + esc(availabilityText(res.availability)) + '</div>';
    }

    function poolSuffix(lbl) {
      return /\bpool\b/i.test(String(lbl || "")) ? String(lbl) : String(lbl || "") + " Pool";
    }

    function renderCapacitySimulatorCard() {
      const res = simulateCapacity(SPEC, state.cap);
      const tierBtns = CM.tiers.map((t) => {
        const capStr = String(t.maxCapacity);
        const lbl = String(t.label || "").includes(capStr) ? t.label : (t.label + " (" + capStr + ")");
        return '<button class="btn btn-sm' + (state.cap.tier === t.id ? " active" : "") + '" data-action="cap-tier" data-val="' + esc(t.id) + '">' + esc(lbl) + '</button>';
      }).join("");

      const es = LOCALE === "es";
      let sliders = "";
      if (CM.kind === "serverless-concurrency") {
        sliders =
          sliderRow("cap-rps", es ? "Pico RPS" : "Peak RPS", res.inputs.rps, 10, 2000, 10, "req/s") +
          sliderRow("cap-dur", es ? "Duración Media" : "Avg Duration", res.inputs.avgDurationMs, 20, 3000, 20, "ms") +
          sliderRow("cap-burst", es ? "Factor de Ráfaga" : "Burst Multiplier", res.inputs.burstFactor, 1, 10, 0.5, "×") +
          sliderRow("cap-q", es ? "Workers de Cola" : "Queue Workers", res.inputs.queueWorkers, 0, 200, 5, "workers");
      } else if (CM.kind === "k8s-replicas") {
        sliders =
          sliderRow("cap-svc", es ? "Microservicios" : "Microservices", res.inputs.serviceCount, 1, 40, 1, "svcs") +
          sliderRow("cap-rep", es ? "Réplicas / Servicio" : "Replicas / Service", res.inputs.replicasPerService, 1, 20, 1, "pods") +
          sliderRow("cap-cpu", "vCPU / Pod", res.inputs.cpuPerPod, 0.25, 4, 0.25, "vCPU") +
          sliderRow("cap-surge", "Rolling maxSurge", res.inputs.surgePct, 0, 100, 5, "%");
      } else if (CM.kind === "custom") {
        sliders =
          sliderRow("cap-demand", es ? "Demanda Base" : "Baseline Demand", res.inputs.demand, 1, 500, 5, CM.unit) +
          sliderRow("cap-mult", es ? "Factor Pico" : "Peak Burst Multiplier", res.inputs.burstMultiplier, 1, 5, 0.25, "×");
      } else {
        sliders =
          sliderRow("cap-inst", CM.apiLabel + (es ? " Instancias" : " Instances"), res.inputs.maxInstances, 1, 12, 1, "inst") +
          sliderRow("cap-winst", CM.workerLabel + (es ? " Instancias" : " Instances"), res.inputs.workerInstances, 0, 12, 1, "inst") +
          sliderRow("cap-api", poolSuffix(CM.apiLabel) + (CM.listenLabel ? " (" + CM.listenLabel + ")" : ""), res.inputs.apiPool, 1, 30, 1, "conn") +
          sliderRow("cap-worker", poolSuffix(CM.workerLabel), res.inputs.workerPool, 1, 30, 1, "conn") +
          sliderRow("cap-job", poolSuffix(CM.jobLabel), res.inputs.jobPool, 0, 20, 1, "conn");
      }

      return '<div class="card col">' +
        '<div class="row-between">' +
          '<div><div class="bold">' + esc(CM.title) + '</div><div class="xs muted">' + (es ? "Modelo · " : "Model · ") + esc(CM.subtitle) +
            (linkedCounts() ? (es ? " · Instancias compartidas con el presupuesto" : " · Instance counts linked to pricing") : "") + '</div></div>' +
          '<div class="row">' +
            '<button class="btn btn-sm" data-action="cap-preset" data-val="current">' + T.capResetCurrent + '</button>' +
            '<button class="btn btn-sm btn-primary" data-action="cap-preset" data-val="recommended">' + T.capApplyRec + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="row" style="gap:6px;">' + tierBtns + '</div>' +
        '<div class="col" style="gap:10px;">' + sliders + '</div>' +
        '<div id="cap-result-box" class="subcard col" style="gap:8px;">' + renderCapResultInner(res) + '</div>' +
      '</div>';
    }

    function sliderRow(id, label, val, min, max, step, unit) {
      if (Number.isFinite(val)) {
        min = Math.min(val, min);
        max = Math.max(val, max);
      }
      return '<div class="col" style="gap:3px;">' +
        '<div class="row-between xs"><span class="muted">' + esc(label) + '</span><span class="mono bold" data-val-for="' + id + '" data-unit="' + esc(unit || "") + '">' + esc(val ?? "?") + ' ' + esc(unit || "") + '</span></div>' +
        '<input type="range" id="' + id + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + esc(val) + '" />' +
      '</div>';
    }

    function renderCostResultInner(res) {
      const complete = res.status === "ESTIMATE";
      const maxLine = Math.max(1, ...res.lineItems.map(l => l.monthlyUsd || 0));
      const context = res.narrative ? '<div class="xs muted">Legacy cost context · ' + esc(res.narrative) + '</div>' : "";
      return (complete ? "" : '<div class="subcard sm" role="status">Known subtotal USD ' + esc(res.knownSubtotalUsd) +
        ' · Unpriced inputs · ' + esc(res.missing.join(", ")) + '</div>') +
        '<div class="row-between"><span class="xs muted">' + esc(T.costPerUnit(res.unitMetricLabel)) + '</span>' +
        '<strong class="num">' + (res.unitCostUsd == null ? "Unknown" : "USD " + fmtUsd(res.unitCostUsd)) + '</strong></div>' +
        '<div class="xs muted">' + esc(res.billingModeApi) + ' · Rounded to whole USD per line</div>' +
        '<div class="col" style="gap:10px;">' + res.lineItems.map(l => {
          return '<div class="col" data-cost-line="' + esc(l.id) + '" style="gap:3px;">' +
            '<div class="row-between sm"><span>' + esc(l.component) + '</span><strong class="num">' +
            (l.monthlyUsd == null ? "Unknown" : "USD " + fmtUsd(l.monthlyUsd)) + '</strong></div>' +
            '<div class="xs muted">' + esc([lineCalculation(l), l.detail].filter(Boolean).join(" · ")) + '</div>' +
            (l.monthlyUsd == null ? '' : '<div class="bar-track" style="height:4px;"><div class="bar-fill" style="width:' +
              Math.round(l.monthlyUsd / maxLine * 100) + '%;background:var(--bar-cost);"></div></div>') + '</div>';
        }).join("") + '</div>' +
        '<div class="subcard xs" id="cost-coverage">' + esc(availabilityText(res.availability)) + '</div>' +
        res.assumptions.map(item => '<div class="xs muted">' + esc(item) + '</div>').join("") + context;
    }

    function renderCostEstimatorCard() {
      const res = estimateCost(SPEC, state.cost);
      const scenarios = COST_M.scenarios || [];
      const es = LOCALE === "es";

      let controlsHtml = "";
      if (IS_FORMULA_COST) {
        controlsHtml = '<div class="col" style="gap:10px;">' + (COST_M.dimensions || []).map((d) => {
          const val = state.cost[d.id];
          if (d.type === "toggle") {
            return '<label class="row-between subcard sm"><span>' + esc(d.label) + '</span><input type="checkbox" data-cost-dim="' + esc(d.id) + '"' + (val ? " checked" : "") + ' /></label>';
          }
          if (d.type === "select") {
            return '<div class="row-between xs"><span class="muted">' + esc(d.label) + '</span><select class="select" data-cost-dim="' + esc(d.id) + '">' +
              (d.options || []).map((o) => '<option value="' + esc(o.value) + '"' + (String(val) === String(o.value) ? " selected" : "") + '>' + esc(o.label) + '</option>').join("") + '</select></div>';
          }
          return '<div class="col" style="gap:3px;"><div class="row-between xs"><span class="muted">' + esc(d.label) + '</span><span class="mono bold" data-val-for="dim-' + esc(d.id) + '" data-unit="' + esc(d.unit || "") + '">' + esc(val) + ' ' + esc(d.unit || "") + '</span></div>' +
            '<input type="range" data-cost-dim="' + esc(d.id) + '" min="' + esc(d.min) + '" max="' + esc(d.max) + '" step="' + esc(d.step || 1) + '" value="' + esc(val) + '" /></div>';
        }).join("") + '</div>';
      } else {
        const L = COST_M.labels || {};
        controlsHtml = '<div class="grid-2" style="gap:10px;">' +
          '<div class="col" style="gap:8px;">' +
            sliderRow("cost-api-inst", (L.apiName || "API") + (es ? " Instancias" : " Instances"), state.cost.apiInstances, 1, 12, 1, "inst") +
            sliderRow("cost-worker-inst", (L.workerName || "Worker") + (es ? " Instancias" : " Instances"), state.cost.workerInstances, 0, 12, 1, "inst") +
            (Number(COST_M.activeBillingThresholdHours ?? COST_M.sseInstanceBillingThresholdHours ?? 0) > 0
              ? sliderRow("cost-hours", es ? "Horas Activas / Streaming" : "Active / Streaming Hours", state.cost.activeHours, 0, 730, 10, "h/mo")
              : '') +
          '</div>' +
          '<div class="col" style="gap:8px;">' +
            sliderRow("cost-storage", es ? "Almacenamiento BD" : "DB Storage", state.cost.storageGb, 0, 500, 1, "GB") +
            sliderRow("cost-units", (es ? "Escala (" : "Scale (") + (L.unitMetricLabel || "units") + ")", state.cost.unitCount, 1, 200, 1, L.unitMetricLabel || "units") +
            '<div class="row" style="gap:8px;flex-wrap:wrap;">' +
              '<label class="row xs"><input type="checkbox" id="cost-waf"' + (state.cost.wafEnabled ? " checked" : "") + '/>' + esc(L.wafLabel || "WAF") + '</label>' +
              '<label class="row xs"><input type="checkbox" id="cost-cdn"' + (state.cost.cdnFrontend ? " checked" : "") + '/>' + esc(L.frontendCdnLabel || "CDN") + '</label>' +
              '<label class="row xs"><input type="checkbox" id="cost-obs"' + (state.cost.observabilityEnabled ? " checked" : "") + '/>' + esc(L.obsLabel || "OTel") + '</label>' +
            '</div>' +
            '<div class="row" style="gap:6px;">' +
              '<select class="select xs" id="cost-queue"><option value="base"' + (state.cost.queueMode !== "ha" && state.cost.queueMode !== "none" ? " selected" : "") + '>' + esc(L.queueBaseOption || (es ? "Cola Base" : "Queue Base")) + '</option><option value="ha"' + (state.cost.queueMode === "ha" ? " selected" : "") + '>' + esc(L.queueHaOption || (es ? "Cola HA" : "Queue HA")) + '</option><option value="none"' + (state.cost.queueMode === "none" ? " selected" : "") + '>' + (es ? "Sin cola ($0)" : "No Queue ($0)") + '</option></select>' +
              '<select class="select xs" id="cost-stg"><option value="off"' + (state.cost.stagingMode === "off" ? " selected" : "") + '>' + esc(L.stagingOffOption || (es ? "Staging Apagado ($0)" : "Staging Off ($0)")) + '</option><option value="zero"' + (state.cost.stagingMode === "zero" ? " selected" : "") + '>Scale-to-0</option><option value="on"' + (state.cost.stagingMode === "on" ? " selected" : "") + '>' + (es ? "Siempre encendido" : "Always-On") + '</option></select>' +
            '</div>' +
          '</div>' +
        '</div>';
      }

      return '<div class="card col">' +
        '<div class="row-between">' +
          '<div><div class="bold">' + T.costTitle + ' (' + esc(res.cloudName) + ')</div><div class="xs muted">' + esc(COST_M.subtitle || "") + '</div></div>' +
          '<div id="cost-total-badge" class="badge badge-neutral num" style="font-size:14px;padding:4px 11px;color:var(--foreground);">' + esc(costHeadline(res)) + '</div>' +
        '</div>' +
        (scenarios.length
          ? '<div class="row" style="gap:6px;">' + scenarios.map((s) =>
              '<button class="btn btn-sm' + (s.tone === "critical" ? " btn-danger" : state.cost.scenario === s.id ? " active" : "") + '" data-action="cost-scenario" data-val="' + esc(s.id) + '">' + esc(s.label) + '</button>'
            ).join("") + '</div>'
          : '') +
        '<div class="row" style="gap:8px;"><button class="btn btn-sm" data-action="cost-reset">' +
        (es ? "Restablecer" : "Reset scenario") + '</button><button class="btn btn-sm" data-action="export-cost">' +
        (es ? "Exportar" : "Export estimate") + ' JSON</button></div>' + controlsHtml +
        '<div id="cost-result-box" class="col" style="gap:10px;">' + renderCostResultInner(res) + '</div>' +
      '</div>';
    }

    function sectionOmissions(...keys) {
      if (!SPEC.reviewScope) return renderUnassessed();
      return reviewSections(SPEC).filter(s => keys.includes(s.key) && !s.supplied)
        .map(s => '<div class="card sm muted" data-omitted="' + s.key + '">' + esc(sectionText(s)) + '</div>').join("");
    }

    function renderUnassessed() {
      const message = LOCALE === "es"
        ? "Sin evaluar. El escaneo no aporta evidencia suficiente para esta sección."
        : "Not assessed. This scan does not provide enough evidence for this section.";
      return '<div class="card muted">' + message + '</div>';
    }

    function renderCapacityTab() {
      const sc = queryScaling(SPEC, { tier: state.cap.tier });
      const matrixHtml = '<div class="card col"><div class="bold">' + T.statelessTitle + '</div>' +
        '<div class="table-wrap"><table><thead><tr>' +
          CORE_I18N[LOCALE].scalingCols.map((c) => '<th>' + esc(c) + '</th>').join("") +
        '</tr></thead><tbody>' +
        (sc.statelessMatrix || []).map((r) => {
          const sf = classifyStatefulness(r);
          const bCls = sf === "stateless" ? "badge-ok" : sf === "nearly-stateless" ? "badge-warn" : "badge-primary";
          return '<tr><td class="semibold">' + esc(r.component) + '</td><td><span class="badge ' + bCls + '">' + esc(r.classification) + '</span></td><td>' + esc(r.stateHeld) + '</td><td>' + esc(r.horizontalReady) + '</td><td class="muted">' + esc(r.blocker) + '</td></tr>';
        }).join("") +
        '</tbody></table></div></div>';

      const stages = sc.stages.length ? '<div class="card col"><div class="bold">' + T.stagesTitle + '</div>' +
        sc.stages.map(st => '<div class="subcard col"><div class="row-between"><span class="badge badge-primary">' +
          esc(st.stage) + '</span><span class="xs muted">' + esc(st.target || "") + '</span></div>' +
          (st.name ? '<div class="semibold sm">' + esc(st.name) + '</div>' : '') +
          '<div class="xs muted">' + esc(st.changes) + '</div></div>').join("") + '</div>' : "";

      const tests = sc.capacityTests.length ? '<div class="card col"><div class="bold">' + T.testsTitle + '</div>' +
        sc.capacityTests.map(ct => {
          const tone = ct.status === "pass" ? "ok" : ct.status === "fail" ? "critical" : ct.status === "planned" ? "neutral" : "warn";
          return '<div class="subcard col" data-test-id="' + esc(ct.id) + '"><div class="row">' +
            '<span class="badge badge-' + tone + '" data-result="' + ct.status + '">' + ct.status + '</span>' +
            '<span class="semibold sm">' + esc(ct.id) + ' · ' + esc(ct.name) + '</span></div>' +
            '<div class="xs muted">' + esc(ct.summary) + '</div></div>';
        }).join("") + '</div>' : "";
      const estimates = sc.estimates.length ? '<div class="card col"><div class="bold">Assumptions and models</div>' +
        sc.estimates.map(row => '<div class="sm">' + esc(row.id) + ' · ' + esc(row.summary) + '</div>').join("") + '</div>' : "";
      const stagesHtml = [stages, tests, estimates].filter(Boolean).join("");

      const capacity = CM.tiers.length ? renderCapacitySimulatorCard() : "";
      const costs = SPEC.costModel ? renderCostEstimatorCard() : "";
      const scaling = SPEC.scaling ? (sc.statelessMatrix?.length ? matrixHtml : "") + stagesHtml : "";
      const omissions = SPEC.reviewScope ? sectionOmissions("capacityModel", "costModel", "scaling") : "";
      if (!capacity && !costs && !scaling) return omissions || renderUnassessed();
      return '<div class="grid-2">' + capacity + costs + '</div>' + scaling + omissions;
    }

    function operationCard(step) {
      if (!step) return "";
      const report = operationReview(step);
      const tone = report.status === "observed" ? "ok" : ["invalid", "failed"].includes(report.status) ? "critical" : "neutral";
      return '<div class="subcard col xs" data-operation-status="' + report.status + '" style="overflow-wrap:anywhere">' +
        '<div><span class="badge badge-' + tone + '">' + report.status + '</span> ' + esc(step.component) + '</div>' +
        '<div>' + esc(report.summary) + '</div></div>';
    }

    function renderMultiCloudTab() {
      const mc = SPEC.multicloud || {};
      const s2z = mc.scaleToZeroVerdict || {};
      const sh = SPEC.selfHosted || {};

      const mcCard = '<div class="card col">' +
        (s2z.headline ? '<div class="bold">' + T.scaleToZeroTitle + '</div>' +
        '<div class="status-strip" style="--strip-accent:var(--success);"><span class="dot" style="background:var(--success);"></span><div>' + esc(s2z.headline) + '</div></div>' +
        '<div class="grid-2">' +
          '<div class="subcard col"><div class="semibold sm" style="color:var(--success-fg);">' + T.canZero + '</div><ul class="xs" style="margin:0 0 0 18px;">' + (s2z.canScaleToZero || []).map((x) => '<li>' + esc(x) + '</li>').join("") + '</ul></div>' +
          '<div class="subcard col"><div class="semibold sm" style="color:var(--warning-fg);">' + T.cannotZero + '</div><ul class="xs" style="margin:0 0 0 18px;">' + (s2z.cannotScaleToZero || []).map((x) => '<li>' + esc(x) + '</li>').join("") + '</ul></div>' +
        '</div>' : '') +
        '<div class="table-wrap"><table><thead><tr>' + CORE_I18N[LOCALE].multicloudCols.map((c) => '<th>' + esc(c) + '</th>').join("") + '</tr></thead><tbody>' +
          (mc.providers || []).map((p) => '<tr><td class="semibold">' + esc(p.name) + '</td><td>' + esc(p.compute) + '</td><td>' + esc(p.scaleToZero) + '</td><td>' + esc(p.database || p.datastore || p.postgres || "—") + '</td><td>' + esc(p.queue || p.messaging || "—") + '</td><td class="mono bold nowrap">' + esc(p.monthlyEst) + '</td></tr>').join("") +
        '</tbody></table></div>' +
      '</div>';

      const ingressGridCls = (sh.ingressOptions || []).length <= 2 ? "grid-2" : "grid-3";
      const addonsGridCls = (sh.addOnServices || []).length <= 2 ? "grid-2" : "grid-3";
      const shCard = sh.notApplicable
        ? '<div class="card col"><div class="row-between"><span class="bold">' + T.selfHostedTitle + '</span><span class="badge badge-low">' + T.notApplicableLabel + '</span></div><div class="sm muted">' + esc(sh.notApplicable) + '</div></div>'
        : '<div class="card col">' +
            '<div><div class="bold">' + esc(sh.headline || T.selfHostedTitle) + '</div><div class="xs muted">' + esc(sh.summary || "") + '</div></div>' +
            (sh.operations || []).map(operationCard).join("") +
            ((sh.ingressOptions || []).length ? '<div class="semibold sm">' + T.ingressTitle + '</div>' : '') +
            '<div class="' + ingressGridCls + '">' + (sh.ingressOptions || []).map((o) =>
              '<div class="subcard col" style="gap:5px;"><div class="row-between"><span class="bold sm">' + esc(o.name) + '</span><span class="badge badge-' + esc(o.status || "ok") + '">' + esc(o.portsOpen || "") + '</span></div>' +
              '<div class="xs">' + esc(o.pros) + '</div><div class="xs muted">' + esc(o.caveats) + '</div></div>'
            ).join("") + '</div>' +
            ((sh.addOnServices || []).length ? '<div class="semibold sm">' + T.addonsTitle + '</div><div class="' + addonsGridCls + '">' + sh.addOnServices.map((a) =>
              '<div class="subcard col" style="gap:5px;"><span class="badge badge-primary" style="align-self:flex-start;">' + esc(a.category) + '</span><div class="bold sm">' + esc(a.tool) + '</div><div class="xs muted">' + esc(a.why) + '</div><div class="xs mono">' + esc(a.exposure) + '</div></div>'
            ).join("") + '</div>' : '') +
            '<div class="grid-2">' +
              '<div class="subcard col"><div class="semibold sm">' + T.bareMetalTitle + '</div><ul class="xs" style="margin:0 0 0 18px;">' + (sh.bareMetalChecklist || []).map((x) => '<li>' + esc(x) + '</li>').join("") + '</ul></div>' +
              '<div class="subcard col"><div class="semibold sm">' + T.graduationTitle + '</div>' + (sh.graduationTriggers || []).map((g) => '<div class="xs" style="margin-bottom:6px;"><strong>' + esc(g.phase) + '</strong> <span class="muted">(' + esc(g.when) + ')</span><br/>' + esc(g.action) + '</div>').join("") + '</div>' +
            '</div>' +
          '</div>';

      const omissions = SPEC.reviewScope ? sectionOmissions("multicloud", "selfHosted") : "";
      return ((SPEC.multicloud ? mcCard : "") + (SPEC.selfHosted ? shCard : "") + omissions) || renderUnassessed();
    }

    const PAGE_ROWS = 200;
    let searchTimer;

    // Exports and pagination share the same filters. Only rendering slices
    // the result, and a pending search is visible to exports immediately.
    function selectedFindings() {
      const query = state.searchQuery.trim().toLowerCase();
      const repo = state.repoFilter.toLowerCase();
      return (SPEC.findings || []).filter(f => {
        if (state.sevFilter !== "all" && f.sev !== state.sevFilter) return false;
        if (repo !== "all" && String(f.repo || "").toLowerCase() !== repo) return false;
        if (state.ownerFilter !== "all" && (!workOpen(f) || workFor(SPEC, f).owner !== state.ownerFilter)) return false;
        if (!query) return true;
        return [f.id, f.title, f.file, f.category, f.impact, f.fix, f.assessment?.status, f.assessment?.check, f.subject?.entry].join(" ").toLowerCase().includes(query);
      });
    }

    function exportSelectedTickets(format) {
      return generateTickets({ ...SPEC, findings: selectedFindings() }, { format });
    }

    function resultPage(list, page, size = PAGE_ROWS) {
      const pages = Math.max(1, Math.ceil(list.length / size));
      const current = Math.max(0, Math.min(page, pages - 1));
      const start = current * size;
      return { items: list.slice(start, start + size), page: current, pages, total: list.length, start };
    }

    function resultPager({ total, page, pages, start, items }, label) {
      const es = LOCALE === "es";
      const caption = total ? (start + 1) + "–" + (start + items.length) + (es ? " de " : " of ") + total : T.noFindings;
      const button = (action, to, text) =>
        '<button type="button" class="btn btn-sm" data-pager="' + action + '" data-page="' + to + '"' +
        (page === to ? ' disabled' : '') + '>' + text + '</button>';
      return '<div class="row-between"><span class="xs mono muted" role="status">' + esc(caption) + '</span>' +
        (pages === 1 ? "" : '<nav class="row" aria-label="' + esc(label) + '">' +
          button("first", 0, es ? "Primera" : "First") +
          button("prev", Math.max(0, page - 1), es ? "Anterior" : "Previous") +
          '<span class="xs mono">' + (es ? "Página " : "Page ") + (page + 1) + " / " + pages + '</span>' +
          button("next", Math.min(pages - 1, page + 1), es ? "Siguiente" : "Next") +
          button("last", pages - 1, es ? "Última" : "Last") + '</nav>') +
        '</div>';
    }

    // Expand only sites on the current page. A single generated file can
    // contain more occurrences than the entire outer page budget.
    let visibleFindings = [];

    function siteList(index, page) {
      const group = visibleFindings[index];
      const data = resultPage(group.sites, page, 25);
      const label = (LOCALE === "es" ? "Ubicaciones de " : "Locations in ") + group.first.evidence.file;
      return resultPager(data, label) +
        '<ul class="native-sites" aria-label="' + esc(label) + '">' +
        data.items.map(f => {
          const e = f.evidence;
          return '<li><span class="mono">' + esc(f.id) + '</span><span>' + esc(f.sev) +
            '</span><span class="mono">L' + esc(e.line) + (e.column ? ':' + esc(e.column) : '') + '</span></li>';
        }).join("") + '</ul>';
    }

    function decisionDetail(f) {
      const a = f.assessment;
      if (!a) return "";
      const cite = e => e && [e.repo, e.file, e.revision].filter(Boolean).join(" · ");
      const fields = [a.rationale, a.condition, a.mitigation, a.requirement, a.demonstrated, cite(a.evidence),
        ...(a.counterEvidence || []).map(c => "Counterevidence · " + cite(c)), f.evidence?.detail];
      if (f.origin?.refs?.length) {
        for (const ref of f.origin.refs) {
          const source = SOURCE_SPEC.findings.find(item => item.origin?.ref === ref);
          fields.push(source ? [source.id, source.title, source.sev, source.file, ref].join(" · ") : ref);
        }
      }
      if (f.decisions && Object.keys(f.decisions).length > 1) {
        for (const [profile, d] of Object.entries(f.decisions)) fields.push(profile + " · " + d.status + " · " + d.check);
      }
      return '<details class="xs muted" style="margin-top:6px;overflow-wrap:anywhere"><summary style="cursor:pointer">' +
        esc(a.status) + ' · ' + esc(f.origin?.kind || "unknown") + '</summary>' +
        '<div class="col" style="gap:5px;margin:8px 0"><b>' + esc(a.confidence) + ' confidence · ' + esc(a.priority) +
        ' priority</b>' + fields.filter(Boolean).map(field => '<span>' + esc(field) + '</span>').join("") + '</div></details>';
    }

    function repositorySignals() {
      const es = LOCALE === "es";
      const evidence = SPEC.evidence || {};
      const rows = [];
      function group(title, items, label) {
        if (!Array.isArray(items) || !items.length) return;
        const list = items.slice(0, 10).map(h => '<div class="xs">' + esc(label(h)) +
          ' · <span class="mono muted">' + esc(h.file + ":" + h.line) + '</span></div>').join("");
        rows.push('<div class="subcard col"><b>' + title + ' · ' + items.length + '</b>' + list +
          (items.length > 10 ? '<span class="xs muted">' + (es ? "Primeros 10. Consulte el Markdown para ver todos." :
            "First 10 shown. See Markdown for the full inventory.") + '</span>' : "") + '</div>');
      }
      group(es ? "Servidores Go" : "Go listeners", evidence.goListeners, h => h.protocol + " · " + h.role);
      group(es ? "Almacenamiento integrado" : "Embedded storage", evidence.embeddedStores, h => h.engine + " · " + h.kind);
      group(es ? "Limitadores" : "Limiters", evidence.goLimiters, h => h.status + " · " + h.excerpt);
      group(es ? "Otros límites" : "Related limits", evidence.requestBounds, h => h.kind);
      const skipped = SPEC.project?.appliedRules?.skipped?.find(s => s.rule === "rate-limiting" && s.entries?.length);
      if (!rows.length && !skipped) return "";
      return '<section class="col" data-repository-signals><b>' + (es ? "Indicios del repositorio" : "Repository evidence") +
        '</b><span class="xs muted">' + (es ? "Confirme qué componentes están activos y qué límites se aplican a las solicitudes." :
          "Verify which components are active and which limits apply to incoming requests.") + '</span>' +
        (skipped ? '<span class="xs">' + esc(skipped.reason) + '</span>' : "") +
        (rows.length ? '<div class="grid-2">' + rows.join("") + '</div>' : "") + '</section>';
    }

    function reviewContext() {
      const active = SPEC.activeAssessment;
      const meta = SPEC.scanMeta;
      if (!meta?.snapshotId && !active) return "";
      const rows = (active?.profiles || []).map(p =>
        '<div class="subcard col"><b>' + esc(p.id) + '</b>' +
        Object.entries(p.origins).map(([k, origin]) => '<span class="xs">' + esc(k) + ' · ' + esc(String(p[k] ?? "—")) +
          ' <span class="muted">(' + esc(origin) + ')</span></span>').join("") + '</div>').join("");
      const excluded = (active?.excluded || []).map(f => '<div class="subcard">' + esc(f.id) + ' · ' + esc(f.title) +
        decisionDetail(f) + '</div>').join("");
      return '<details class="card" style="overflow-wrap:anywhere"><summary class="semibold" style="cursor:pointer">' +
        (LOCALE === "es" ? "Fuentes y alcance" : "Evidence and assessment scope") + '</summary><div class="col" style="margin-top:10px">' +
        '<span class="xs mono muted">' + esc(meta?.snapshotId || "Legacy snapshot") + '</span>' +
        '<span class="xs mono muted">Scanner ' + esc(meta?.toolBuild || "unknown") + ' · Source ' + esc(meta?.commitSha || "unverified") + '</span>' +
        (active?.outsideScope ? '<span class="xs muted">' + active.outsideScope +
          (LOCALE === "es" ? " observaciones fuera de este perfil. Consulte el análisis original." : " observations outside this profile. See the original scan for the full inventory.") + '</span>' : "") +
        (rows ? '<div class="grid-2">' + rows + '</div>' : "") + repositorySignals() + excluded + '</div></details>';
    }

    function findingRow({ first: f, sites, lines, levels }, index) {
      const e = f.evidence;
      const repeat = sites?.length > 1;
      const es = LOCALE === "es";
      let evidence = '<span class="mono xs muted">' + esc(f.file) + '</span>';
      if (repeat) {
        const count = sites.length + (es ? " apariciones" : " occurrences");
        const lineCount = lines.size + (es ? (lines.size === 1 ? " línea" : " líneas") : (lines.size === 1 ? " line" : " lines"));
        evidence = '<div class="native-file mono xs">' + esc(e.file) + '</div>' +
          '<details name="native-locations" data-sites="' + index + '"><summary>' + count + ' · ' + lineCount +
          '</summary><div class="site-page"></div></details>';
      } else if (e?.kind === "present" && e.file && e.line) {
        const ref = e.file + ":" + e.line + (sites && e.column ? ":" + e.column : "");
        evidence = '<div class="col" style="gap:2px;"><span class="native-file mono xs">' + esc(ref) + '</span>' +
          (e.detail ? '<span class="xs muted">' + esc(e.detail) + '</span>' : '') + '</div>';
      } else if (e?.kind === "absent") {
        evidence = '<div class="col" style="gap:2px;"><span class="mono xs muted">' + esc(f.file || e.file || (LOCALE === "es" ? "Proyecto" : "Project scope")) +
          '</span><span class="xs muted">absent · ' + esc(String(e.scope?.fileCount ?? 0)) + ' files searched</span></div>';
      }
      const badges = [...(levels || [[f.sev, 1]])].map(([level, n]) =>
        '<span class="badge badge-' + esc(level) + '">' + esc(level) + (levels?.size > 1 ? " × " + n : "") + '</span>').join(" ");
      const id = repeat ? sites.length + " IDs" : f.id;
      const work = workFor(SPEC, f);
      const action = workOpen(f)
        ? '<div class="xs muted">' + esc(describeWork(work)) + '</div>' + esc(f.work ? work.checks.join(" · ") : f.assessment?.check || f.fix)
        : '<div class="xs muted">Excluded from actionable work</div>';
      return '<tr><td class="mono semibold nowrap">' + esc(id) + '</td><td>' + badges +
        '</td><td class="mono xs nowrap">' + esc(f.repo) + '</td><td class="xs nowrap">' + esc(f.category) +
        '</td><td class="semibold">' + esc(f.title) + decisionDetail(f) + '</td><td>' + evidence + '</td><td class="xs">' + action + operationCard(f.operation) + '</td></tr>';
    }

    function renderFindingsPage() {
      const selected = selectedFindings();
      if (!SPEC.findings?.length && SPEC.reviewScope) {
        return SPEC.reviewScope.sections?.findings?.status === "assessed"
          ? '<div class="subcard sm">No findings in the reviewed scope.</div>' : sectionOmissions("findings");
      }
      const rows = groupNativeFindings(selected);
      const data = resultPage(rows, state.findingsPage);
      visibleFindings = data.items;
      const note = rows.length === selected.length ? "" : '<div class="xs muted">' +
        (LOCALE === "es" ? selected.length + " hallazgos en " + rows.length + " filas · Código nativo agrupado por archivo y API"
          : selected.length + " findings in " + rows.length + " rows · Native code grouped by file and API") + '</div>';
      return note + resultPager(data, T.findingsTitle) +
        '<div class="table-wrap"><table><thead><tr>' + CORE_I18N[LOCALE].findingsCols.map((c) => '<th>' + esc(c) + '</th>').join("") + '</tr></thead><tbody>' +
          data.items.map(findingRow).join("") +
        '</tbody></table></div>';
    }

    function renderChecklistPage() {
      const data = resultPage(SPEC.checklist || [], state.checklistPage);
      return resultPager(data, T.checklistTitle) + '<div class="grid-2">' +
        data.items.map((item) => {
          const prio = classifyChecklistPriority(item);
          const done = Boolean(state.checklistState[item.id]);
          return '<label class="subcard row" style="align-items:flex-start;cursor:pointer;">' +
            '<input type="checkbox" data-check="' + esc(item.id) + '"' + (done ? " checked" : "") + '/>' +
            '<div class="col" style="gap:3px;flex:1;"><div class="row-between"><span class="mono xs muted">' + esc(item.id) + '</span><span class="badge badge-' + prio + '">' + esc(item.tag || prio) + '</span></div>' +
            '<span class="xs check-label" style="' + (done ? "text-decoration:line-through;opacity:0.6;" : "") + '">' + esc(item.label) + '</span></div></label>';
        }).join("") +
        '</div>';
    }

    function renderIamTab() {
      const iam = SPEC.iamAndNetwork || {};
      const ilb = iam.ilbVerdict || {};
      const findingRepos = [...new Set((SPEC.findings || []).map((f) => f.repo).filter(Boolean))];
      const repos = findingRepos.length ? findingRepos : [...new Set((SPEC.project?.repos || []).map((r) => r.name).filter(Boolean))];

      const iamCards = !SPEC.iamAndNetwork ? sectionOmissions("iamAndNetwork") : '<div class="grid-2">' +
        '<div class="card col">' +
          '<div class="row-between"><span class="bold">' + T.ilbTitle + '</span><span class="badge ' + (ilb.neededNow == null ? "badge-neutral" : ilb.neededNow ? "badge-warn" : "badge-ok") + '">' + (ilb.neededNow == null ? "Unknown" : ilb.neededNow ? T.ilbNeeded : T.ilbNotNeeded) + '</span></div>' +
          '<div class="sm">' + esc(ilb.summary || "") + '</div>' +
          '<ul class="xs muted" style="margin:0 0 0 18px;">' + (ilb.reasons || []).map((r) => '<li>' + esc(r) + '</li>').join("") + '</ul>' +
        '</div>' +
        '<div class="card col"><div class="bold">' + T.sepTitle + '</div><ul class="xs" style="margin:0 0 0 18px;">' + (iam.separationPrinciples || []).map((p) => '<li>' + esc(p) + '</li>').join("") + '</ul></div>' +
      '</div>' +
      '<div class="card col"><div class="bold">' + T.saTitle + '</div><div class="table-wrap"><table><thead><tr>' +
        CORE_I18N[LOCALE].iamCols.map((c) => '<th>' + esc(c) + '</th>').join("") +
      '</tr></thead><tbody>' +
        (iam.serviceAccounts || []).map((sa) => '<tr><td class="mono semibold">' + esc(sa.name) + '</td><td>' + esc(sa.workload) + '</td><td class="xs">' + esc((sa.roles || []).join("; ")) + '</td><td class="xs">' + esc((sa.secrets || []).join(", ")) + '</td><td class="xs muted">' + esc(sa.mustNotHave) + '</td></tr>').join("") +
      '</tbody></table></div></div>';
      return reviewContext() + iamCards + '<div class="card col">' +
        '<div class="row-between">' +
          '<span class="bold">' + T.findingsTitle + '</span>' +
          '<div class="row" style="gap:6px;">' +
            '<select class="select" id="sev-filter"><option value="all">' + T.allSev + '</option><option value="critical"' + (state.sevFilter === "critical" ? " selected" : "") + '>' + (LOCALE === "es" ? "Crítico" : "Critical") + '</option><option value="high"' + (state.sevFilter === "high" ? " selected" : "") + '>' + (LOCALE === "es" ? "Alto" : "High") + '</option><option value="medium"' + (state.sevFilter === "medium" ? " selected" : "") + '>' + (LOCALE === "es" ? "Medio" : "Medium") + '</option><option value="low"' + (state.sevFilter === "low" ? " selected" : "") + '>' + (LOCALE === "es" ? "Bajo" : "Low") + '</option></select>' +
            '<select class="select" id="repo-filter"><option value="all">' + T.allRepos + '</option>' + repos.map((r) => '<option value="' + esc(r) + '"' + (state.repoFilter === r ? " selected" : "") + '>' + esc(r) + '</option>').join("") + '</select>' +
            '<select class="select" id="owner-filter" aria-label="Work owner"><option value="all">All owners</option>' +
              ["operator", "maintainer", "reviewer"].map(role => '<option value="' + role + '"' +
                (state.ownerFilter === role ? " selected" : "") + '>' + role + '</option>').join("") + '</select>' +
            '<input class="input" id="finding-search" type="search" aria-label="' + esc(T.searchPlaceholder) + '" style="min-width:230px;" placeholder="' + esc(T.searchPlaceholder) + '" value="' + esc(state.searchQuery) + '" />' +
            '<button class="btn btn-sm btn-primary" data-action="export-jira">' + T.exportJira + '</button>' +
            '<button class="btn btn-sm" data-action="export-linear">' + T.exportLinear + '</button>' +
            '<button class="btn btn-sm" data-action="copy-tickets-md">' + T.copyTicketsMd + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="col" id="findings-page">' + renderFindingsPage() + '</div>' +
      '</div>' +
      '<div class="card col"><div class="bold">' + T.checklistTitle + '</div>' +
        '<div class="col" id="checklist-page">' + renderChecklistPage() + '</div>' +
      '</div>';
    }

    function renderComplianceTab() {
      if (!SPEC.compliance) return sectionOmissions("compliance");
      const c = SPEC.compliance || {};
      if (c.notApplicable) {
        return '<div class="card col"><div class="row-between"><span class="bold">' + T.gdprTitle + '</span><span class="badge badge-low">' + T.notApplicableLabel + '</span></div><div class="sm muted">' + esc(c.notApplicable) + '</div></div>';
      }
      const fallbackBadge = (st) => st === "ok" ? CORE_I18N[LOCALE].readinessOk : st === "warn" ? CORE_I18N[LOCALE].readinessWarn : CORE_I18N[LOCALE].readinessCritical;

      return '<div class="card col">' +
        '<div class="bold">' + T.gdprTitle + (c.auditScopeLabel ? ' (' + esc(c.auditScopeLabel) + ')' : '') + '</div>' +
        '<div class="grid-2">' + (c.gdprScorecard || []).map((g) =>
          '<div class="subcard col" style="gap:5px;"><div class="row-between"><span class="bold sm">' + esc(g.area) + '</span><span class="badge badge-' + esc(g.status) + '">' + esc(g.status.toUpperCase()) + '</span></div>' +
          '<div class="xs muted">' + esc(g.codeEvidence) + '</div><div class="xs">' + esc(g.gap) + '</div></div>'
        ).join("") + '</div>' +
      '</div>' +
      '<div class="grid-2">' +
        '<div class="card col"><div class="bold">' + esc(c.reprocessingTitle || T.reprocessTitle) + '</div><ul class="xs" style="margin:0 0 0 18px;">' + (c.reprocessingRisks || []).map((r) => '<li>' + esc(r) + '</li>').join("") + '</ul></div>' +
        '<div class="card col"><div class="bold">' + T.customersTitle + '</div>' + (c.customerReadiness || []).map((cr) =>
          '<div class="subcard col" style="gap:4px;"><div class="row-between"><span class="semibold sm">' + esc(cr.segment) + '</span><span class="badge badge-' + esc(cr.status) + '">' + esc(cr.badge || fallbackBadge(cr.status)) + '</span></div><div class="xs muted">' + esc(cr.detail) + '</div></div>'
        ).join("") + '</div>' +
      '</div>' +
      '<div class="card col"><div class="bold">' + T.contractsTitle + '</div><div class="grid-2">' + (c.contractualChecklist || []).map((ct) =>
        '<div class="subcard col" style="gap:3px;"><div class="semibold sm">' + esc(ct.item) + '</div><div class="xs muted">' + esc(ct.why) + '</div></div>'
      ).join("") + '</div></div>';
    }

    function renderMarkdownTab() {
      const fullMd = exportMarkdown(SPEC, { cost: state.cost, tier: state.cap.tier });
      const envCount = ENV_KEYS.length;
      const viewKeys = Object.keys(SPEC.views || {});
      const flowStepKeys = Object.keys(SPEC.flowSteps || {});
      const resourceCount = 12 + envCount * 2 + viewKeys.length;
      const sampleDrill = listDrillableNodes(SPEC)[0];
      const cliCheatsheet = [
        "# UNIX CLI (grep / jq / Select-String friendly)",
        "node infra-lens/bin/infra-lens.mjs findings --spec infra-spec.json --sev critical",
        CM.tiers.length ? "node infra-lens/bin/infra-lens.mjs capacity --spec infra-spec.json --maxInstances 2 --apiPool 5" : null,
        SPEC.costModel ? "node infra-lens/bin/infra-lens.mjs cost --spec infra-spec.json --scenario " + (state.cost.scenario || "<scenario>") : null,
        sampleDrill ? "node infra-lens/bin/infra-lens.mjs internals --spec infra-spec.json --env " + sampleDrill.env + " --node " + sampleDrill.nodeId : null,
        flowStepKeys.length ? "node infra-lens/bin/infra-lens.mjs flow --spec infra-spec.json --flow " + flowStepKeys[0] : null,
        envCount > 1 ? "node infra-lens/bin/infra-lens.mjs diff --spec infra-spec.json --from " + ENV_KEYS[0] + " --to " + ENV_KEYS[ENV_KEYS.length - 1] : null,
        (viewKeys.length >= 2
          ? "node infra-lens/bin/infra-lens.mjs diff --spec infra-spec.json --fromView " + viewKeys[0] + " --toView " + viewKeys[1]
          : null),
        envCount ? "node infra-lens/bin/infra-lens.mjs blast-radius --spec infra-spec.json --env " + ENV_KEYS[0] + " --node " + (SPEC.environments?.[ENV_KEYS[0]]?.nodes?.[0]?.id || "api") : null,
        envCount ? "node infra-lens/bin/infra-lens.mjs layout --spec infra-spec.json --out infra-spec.json" : null,
        envCount ? "node infra-lens/bin/infra-lens.mjs export-mermaid --spec infra-spec.json --env " + ENV_KEYS[0] : null,
        "node infra-lens/bin/infra-lens.mjs scan . --save && node infra-lens/bin/infra-lens.mjs changes",
        "node infra-lens/bin/infra-lens.mjs tickets --spec infra-spec.json --format jira-csv --out tickets.csv",
        "",
        "# Local stdio MCP Server (21 tools, " + resourceCount + " resources, 2 prompts)",
        "node infra-lens/bin/infra-lens.mjs mcp --spec infra-spec.json",
        "",
        "# Mount as UNIX VFS via openai/mcpfs (Linux/macOS FUSE)",
        "mcpfs-fusefs /mnt/infra --uri 'stdio://node?args=infra-lens/bin/infra-lens.mjs,mcp,--spec,infra-spec.json'",
        "",
        "# Cross-platform fallback (Windows / macOS / Linux — no FUSE needed)",
        "node infra-lens/bin/infra-lens.mjs materialize --spec infra-spec.json --out .mcpfs",
      ].filter((x) => x !== null).join("\n");

      return '<div class="card col">' +
        '<div class="row-between">' +
          '<span class="bold">' + T.cliMcpTitle + '</span>' +
          '<div class="row">' +
            '<button class="btn btn-sm btn-primary" data-action="copy-md">' + T.copyMd + '</button>' +
            '<button class="btn btn-sm" data-action="download-md">' + T.downloadMd + '</button>' +
          '</div>' +
        '</div>' +
        '<pre class="mono xs" style="background:var(--sidebar);border:1px solid var(--border);border-radius:8px;padding:12px;overflow-x:auto;margin:0;"><code>' + esc(cliCheatsheet) + '</code></pre>' +
      '</div>' +
      '<div class="card md-prose">' + miniMdToHtml(fullMd) + '</div>';
    }

    function render() {
      clearTimeout(searchTimer);
      const app = document.getElementById("app");
      let body = "";
      if (state.tab === "topology") body = renderTopologyTab();
      else if (state.tab === "capacity") body = renderCapacityTab();
      else if (state.tab === "multicloud") body = renderMultiCloudTab();
      else if (state.tab === "iam") body = renderIamTab();
      else if (state.tab === "compliance") body = renderComplianceTab();
      else body = renderMarkdownTab();

      app.innerHTML = renderHeader() + body;
      bindEvents();
    }

    function bindEvents() {
      const search = document.getElementById("build-search");
      if (search) {
        search.addEventListener("submit", e => {
          e.preventDefault();
          state.buildOptions.query = search.querySelector("input").value.trim();
          state.buildOptions.page = 0;
          render();
        });
      }
      document.querySelectorAll("[data-tab]").forEach((el) => {
        el.addEventListener("click", () => { state.tab = el.dataset.tab; render(); });
      });

      const highlightNodeAcrossCanvases = (nid, scopeSvg) => {
        const svgs = scopeSvg && !state.compareMode ? [scopeSvg] : Array.from(document.querySelectorAll(".canvas-svg"));
        svgs.forEach((svg) => {
          const hotNodes = new Set([nid]);
          let found = false;
          svg.querySelectorAll(".node-group").forEach((ng) => {
            if (ng.dataset.node === nid) found = true;
          });
          if (!found && !state.compareMode) return;
          svg.classList.add("has-hover");
          svg.querySelectorAll(".edge-group").forEach((eg) => {
            if (eg.dataset.from === nid || eg.dataset.to === nid) {
              eg.classList.add("is-hot");
              hotNodes.add(eg.dataset.from);
              hotNodes.add(eg.dataset.to);
            } else {
              eg.classList.remove("is-hot");
            }
          });
          svg.querySelectorAll(".node-group").forEach((ng) => {
            ng.classList.toggle("is-hot", hotNodes.has(ng.dataset.node));
          });
        });
      };

      const highlightEdgeAcrossCanvases = (fromId, toId) => {
        document.querySelectorAll(".canvas-svg").forEach((svg) => {
          svg.classList.add("has-hover");
          svg.querySelectorAll(".edge-group").forEach((eg) => {
            const match = eg.dataset.from === fromId && eg.dataset.to === toId;
            eg.classList.toggle("is-hot", match);
          });
          svg.querySelectorAll(".node-group").forEach((ng) => {
            const match = ng.dataset.node === fromId || ng.dataset.node === toId;
            ng.classList.toggle("is-hot", match);
          });
        });
      };

      const clearAllCanvasHover = () => {
        document.querySelectorAll(".canvas-svg").forEach((svg) => {
          svg.classList.remove("has-hover");
          svg.querySelectorAll(".is-hot").forEach((x) => x.classList.remove("is-hot"));
        });
      };

      document.querySelectorAll(".node-drill-pill").forEach((el) => {
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          drillIntoView(el.dataset.drillView);
        });
      });

      document.querySelectorAll(".node-compare-drill-pill").forEach((el) => {
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          state.compareViewA = el.dataset.compareFromView || null;
          state.compareViewB = el.dataset.compareToView || null;
          state.compareNodeId = el.dataset.compareNode || null;
          state.zoom = 1;
          render();
        });
      });

      document.querySelectorAll(".node-group").forEach((el) => {
        if (el.closest(".build-overview")) {
          el.addEventListener("keydown", e => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            openBuildEntry(el.dataset.node);
          });
        }
        el.addEventListener("click", () => {
          if (!state.compareMode) {
            if (el.closest(".build-overview")) return openBuildEntry(el.dataset.node);
            state.selectedNode = el.dataset.node;
            if (state.blastMode) {
              state.blastNodeId = el.dataset.node;
            }
            render();
          }
        });
        el.addEventListener("dblclick", (e) => {
          e.stopPropagation();
          if (!state.compareMode && el.dataset.childView) {
            drillIntoView(el.dataset.childView);
          } else if (state.compareMode && (el.dataset.compareFromView || el.dataset.compareToView)) {
            state.compareViewA = el.dataset.compareFromView || null;
            state.compareViewB = el.dataset.compareToView || null;
            state.compareNodeId = el.dataset.node || null;
            state.zoom = 1;
            render();
          }
        });
        el.addEventListener("mouseenter", () => {
          highlightNodeAcrossCanvases(el.dataset.node, el.closest("svg"));
        });
        el.addEventListener("mouseleave", clearAllCanvasHover);
      });

      document.querySelectorAll("[data-diff-node]").forEach((el) => {
        el.addEventListener("mouseenter", () => highlightNodeAcrossCanvases(el.dataset.diffNode, null));
        el.addEventListener("mouseleave", clearAllCanvasHover);
      });

      document.querySelectorAll("[data-diff-edge]").forEach((el) => {
        el.addEventListener("mouseenter", () => {
          const parts = String(el.dataset.diffEdge || "").split("->");
          if (parts.length === 2) highlightEdgeAcrossCanvases(parts[0], parts[1]);
        });
        el.addEventListener("mouseleave", clearAllCanvasHover);
      });

      document.querySelectorAll("[data-action]").forEach((el) => {
        el.addEventListener("click", (e) => {
          const act = el.dataset.action;
          const val = el.dataset.val;
          if (act === "build-go") {
            openBuildEntry(val);
          } else if (act === "build-page" || act === "build-ref-page") {
            state.buildOptions[act === "build-page" ? "page" : "referencePage"] = Number(val);
            render();
          } else if (act === "build-section") {
            state.buildOptions.section = val;
            state.buildOptions.referencePage = 0;
            render();
          } else if (act === "build-clear") {
            state.buildOptions.query = "";
            state.buildOptions.page = 0;
            render();
          } else if (act === "set-env") {
            state.buildOptions = {};
            state.env = val;
            state.activeViewId = null;
            const envNodes = SPEC.environments?.[val]?.nodes || [];
            if (state.blastMode && state.blastNodeId && envNodes.some((n) => n.id === state.blastNodeId)) {
              state.selectedNode = state.blastNodeId;
            } else {
              state.selectedNode = envNodes[0]?.id || null;
              if (state.blastMode) state.blastNodeId = state.selectedNode;
            }
            render();
          } else if (act === "drill-into") {
            drillIntoView(val);
          } else if (act === "drill-up") {
            drillUpOneLevel();
          } else if (act === "drill-crumb") {
            const kind = el.dataset.kind;
            const vId = el.dataset.view;
            if (kind === "environment" && SPEC.environments?.[vId]) {
              state.env = vId;
              state.activeViewId = null;
              state.selectedNode = SPEC.environments?.[vId]?.nodes?.[0]?.id || null;
              state.zoom = 1;
              render();
            } else if (SPEC.views && SPEC.views[vId]) {
              drillIntoView(vId);
            }
          } else if (act === "compare-drill") {
            state.compareViewA = el.dataset.fromView || null;
            state.compareViewB = el.dataset.toView || null;
            state.compareNodeId = el.dataset.node || null;
            state.zoom = 1;
            render();
          } else if (act === "compare-drill-up") {
            state.compareViewA = null;
            state.compareViewB = null;
            state.compareNodeId = null;
            state.zoom = 1;
            render();
          } else if (act === "set-compare") {
            state.compareMode = val === "true";
            if (state.compareMode) {
              state.blastMode = false;
            } else {
              state.compareViewA = null;
              state.compareViewB = null;
              state.compareNodeId = null;
            }
            render();
          } else if (act === "swap-compare") {
            const tmp = state.compareA;
            state.compareA = state.compareB;
            state.compareB = tmp;
            if (state.compareViewA || state.compareViewB) {
              const tmpV = state.compareViewA;
              state.compareViewA = state.compareViewB;
              state.compareViewB = tmpV;
            }
            render();
          } else if (act === "toggle-focus-delta") {
            state.compareFocusDelta = !state.compareFocusDelta;
            render();
          } else if (act === "set-clayout") {
            state.compareLayout = val;
            render();
          } else if (act === "set-flip") {
            state.compareFlipSide = val;
            render();
          } else if (act === "set-flow") {
            state.flow = val;
            state.activeFlowStep = 0;
            if (val !== "all" && SPEC.flowSteps && SPEC.flowSteps[val]) {
              const wt = getFlowWalkthrough(SPEC, val);
              const curKey = state.activeViewId || state.env;
              if (wt.found && wt.steps.length && !wt.steps.some((s) => s.viewId === curKey)) {
                const s0 = wt.steps[0];
                if (s0.isChildView && SPEC.views && SPEC.views[s0.viewId]) {
                  state.activeViewId = s0.viewId;
                  if (s0.parentEnv && SPEC.environments?.[s0.parentEnv]) state.env = s0.parentEnv;
                } else if (SPEC.environments?.[s0.viewId]) {
                  state.env = s0.viewId;
                  state.activeViewId = null;
                }
              }
            }
            render();
          } else if (act === "set-flow-step") {
            if (e && e.stopPropagation) e.stopPropagation();
            navigateToFlowStep(Number(val || 0));
          } else if (act === "step-flow-prev") {
            const wt = getFlowWalkthrough(SPEC, state.flow);
            if (wt.found && wt.steps.length) {
              const idx = wt.steps.findIndex((s) => s.step === state.activeFlowStep);
              const nextStep = idx <= 0 ? wt.steps[wt.steps.length - 1].step : wt.steps[idx - 1].step;
              navigateToFlowStep(nextStep);
            }
          } else if (act === "step-flow-next") {
            const wt = getFlowWalkthrough(SPEC, state.flow);
            if (wt.found && wt.steps.length) {
              const idx = wt.steps.findIndex((s) => s.step === state.activeFlowStep);
              const nextStep = idx === -1 || idx >= wt.steps.length - 1 ? wt.steps[0].step : wt.steps[idx + 1].step;
              navigateToFlowStep(nextStep);
            }
          } else if (act === "jump-flow-step") {
            if (state.activeFlowStep > 0) navigateToFlowStep(state.activeFlowStep);
          } else if (act === "toggle-labels") {
            state.labelMode = state.labelMode === "all" ? "compact" : "all";
            render();
          } else if (act === "toggle-blast") {
            toggleBlastMode();
          } else if (act === "simulate-blast" || act === "focus-blast-node") {
            toggleBlastMode(val);
          } else if (act === "exit-blast") {
            state.blastMode = false;
            render();
          } else if (act === "export-svg") {
            exportTopologySvgFile();
          } else if (act === "export-png") {
            exportTopologyPngFile();
          } else if (act === "copy-mermaid") {
            const viewKey = state.compareMode ? (state.compareViewB || state.compareB) : (state.activeViewId || state.env);
            const mmd = exportMermaid(SPEC, { view: viewKey, flow: state.flow !== "all" ? state.flow : undefined });
            copyText(mmd, LOCALE === "es" ? "Mermaid copiado al portapapeles" : "Mermaid copied to clipboard");
          } else if (act === "zoom") {
            if (val === "in") state.zoom = Math.min(2.2, Number((state.zoom + 0.15).toFixed(2)));
            else if (val === "out") state.zoom = Math.max(0.6, Number((state.zoom - 0.15).toFixed(2)));
            else state.zoom = 1;
            render();
          } else if (act === "export-env") {
            const payload = state.activeViewId && SPEC.views && SPEC.views[state.activeViewId]
              ? getNodeInternals(SPEC, state.env, null, state.activeViewId)
              : exportSingleEnvironment(SPEC, state.env);
            const slug = state.activeViewId ? ("view-" + state.activeViewId) : ("env-" + state.env);
            downloadFile((SPEC.project?.id || "infra") + "-" + slug + ".json", JSON.stringify(payload, null, 2), "application/json");
          } else if (act === "export-diff") {
            const cmp = buildComparePayload();
            const prefix = cmp.isInternalCompare ? "view-diff-" : "diff-";
            downloadFile((SPEC.project?.id || "infra") + "-" + prefix + cmp.fromSlug + "-to-" + cmp.toSlug + ".json", JSON.stringify(cmp.diff, null, 2), "application/json");
          } else if (act === "copy-adr-prompt") {
            const cmp = buildComparePayload();
            const fence = String.fromCharCode(96).repeat(3);
            const prompt = cmp.suggestedAgentPrompt + "\n\n" + fence + "json\n" + JSON.stringify(cmp.diff, null, 2) + "\n" + fence;
            copyText(prompt, T.copied);
          } else if (act === "cap-tier") {
            state.cap.tier = val;
            state.cost.tier = val;
            render();
          } else if (act === "cap-preset") {
            const src = val === "recommended" ? CM.recommended : CM.current;
            state.cap = { ...state.cap, ...src };
            if (src.tier) state.cost.tier = src.tier;
            if (linkedCounts()) {
              state.cost.apiInstances = state.cap.maxInstances;
              state.cost.workerInstances = state.cap.workerInstances;
            }
            render();
          } else if (act === "cost-scenario" || act === "cost-reset") {
            applyCostScenario(act === "cost-reset" ? state.cost.scenario : val);
            render();
          } else if (act === "export-cost") {
            downloadFile((SPEC.project?.id || "infra") + "-estimate.json",
              JSON.stringify(estimateCost(SPEC, state.cost), null, 2), "application/json");
          } else if (act === "export-jira") {
            const csv = exportSelectedTickets("jira-csv");
            downloadFile((SPEC.project?.id || "infra") + "-jira-tickets.csv", csv, "text/csv");
          } else if (act === "export-linear") {
            const csv = exportSelectedTickets("linear-csv");
            downloadFile((SPEC.project?.id || "infra") + "-linear-tickets.csv", csv, "text/csv");
          } else if (act === "copy-tickets-md") {
            const md = exportSelectedTickets("md");
            copyText(md, T.copied);
          } else if (act === "copy-md") {
            copyText(exportMarkdown(SPEC, { fullFindings: true, cost: state.cost, tier: state.cap.tier }), T.copied);
          } else if (act === "toggle-theme") {
            currentTheme = currentTheme === "dark" ? "light" : "dark";
            applyTheme(currentTheme);
            render();
          } else if (act === "import-spec") {
            const inp = document.getElementById("spec-file-input");
            if (inp) inp.click();
          } else if (act === "export-spec") {
            downloadFile((SPEC.project?.id || "infra") + "-spec.json", JSON.stringify(SPEC.activeAssessment ? { ...SOURCE_SPEC, assessmentPlan: { ...SOURCE_SPEC.assessmentPlan, defaultProfile: SPEC.activeAssessment.id } } : SOURCE_SPEC, null, 2), "application/json");
          } else if (act === "download-md") {
            downloadFile((SPEC.project?.id || "infra") + "-infra-analysis.md", exportMarkdown(SPEC, { fullFindings: true, cost: state.cost, tier: state.cap.tier }), "text/markdown");
          }
        });
      });

      const fileInp = document.getElementById("spec-file-input");
      if (fileInp) {
        fileInp.addEventListener("change", (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            try {
              const parsed = JSON.parse(String(reader.result || "{}"));
              if (!parsed.project || (!parsed.environments && !parsed.reviewScope)) throw new Error("Missing project, topology or review scope");
              reloadSpec(parsed);
              showToast((LOCALE === "es" ? "Spec cargado: " : "Loaded spec: ") + parsed.project.name);
            } catch (err) {
              showToast((LOCALE === "es" ? "JSON inválido: " : "Invalid JSON: ") + err.message);
            }
          };
          reader.readAsText(file);
        });
      }

      // Global keyboard shortcuts (1-6 tabs, T theme, +/-/0 zoom, / search) — bound once
      if (!window.__infraLensKeysBound) {
        window.__infraLensKeysBound = true;
        const tabOrder = ["topology", "capacity", "multicloud", "iam", "compliance", "markdown"];
        window.addEventListener("keydown", (e) => {
          const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : "";
          if (tag === "input" || tag === "textarea" || tag === "select" || e.metaKey || e.ctrlKey || e.altKey) return;
          if (e.key >= "1" && e.key <= "6") {
            state.tab = tabOrder[Number(e.key) - 1];
            render();
          } else if (e.key === "t" || e.key === "T") {
            currentTheme = currentTheme === "dark" ? "light" : "dark";
            applyTheme(currentTheme);
            render();
          } else if (e.key === "+" || e.key === "=") {
            state.zoom = Math.min(2.2, Number((state.zoom + 0.15).toFixed(2)));
            render();
          } else if (e.key === "-") {
            state.zoom = Math.max(0.6, Number((state.zoom - 0.15).toFixed(2)));
            render();
          } else if (e.key === "0") {
            state.zoom = 1;
            render();
          } else if ((e.key === "b" || e.key === "B") && state.tab === "topology" && !state.compareMode) {
            toggleBlastMode();
          } else if ((e.key === "f" || e.key === "F") && state.tab === "topology" && state.compareMode) {
            state.compareLayout = "flip";
            state.compareFlipSide = state.compareFlipSide === "A" ? "B" : "A";
            render();
          } else if (e.key === "Escape") {
            if (state.tab === "topology" && !state.compareMode && state.blastMode) {
              state.blastMode = false;
              e.preventDefault();
              render();
            } else if (state.tab === "topology" && drillUpOneLevel()) {
              e.preventDefault();
            }
          } else if (e.key === "Backspace") {
            if (state.tab === "topology" && drillUpOneLevel()) {
              e.preventDefault();
            }
          } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && state.tab === "topology" && !state.compareMode && state.flow !== "all" && SPEC.flowSteps && SPEC.flowSteps[state.flow]) {
            const wt = getFlowWalkthrough(SPEC, state.flow);
            if (wt.found && wt.steps.length) {
              e.preventDefault();
              const idx = wt.steps.findIndex((s) => s.step === state.activeFlowStep);
              const nextStep = e.key === "ArrowRight"
                ? (idx === -1 || idx >= wt.steps.length - 1 ? wt.steps[0].step : wt.steps[idx + 1].step)
                : (idx <= 0 ? wt.steps[wt.steps.length - 1].step : wt.steps[idx - 1].step);
              navigateToFlowStep(nextStep);
            }
          } else if (e.key === "/") {
            e.preventDefault();
            state.tab = "iam";
            render();
            const inp = document.getElementById("finding-search");
            if (inp) inp.focus();
          }
        });
      }

      // Real drag-to-pan on topology SVG viewports (single global window listener — zero listener leaks)
      if (!window.__infraLensPanBound) {
        window.__infraLensPanBound = true;
        window.addEventListener("mousemove", (e) => {
          const p = window.__infraLensPan;
          if (!p) return;
          p.vp.scrollLeft = p.sl - (e.clientX - p.sx);
          p.vp.scrollTop = p.st - (e.clientY - p.sy);
        });
        window.addEventListener("mouseup", () => { window.__infraLensPan = null; });
      }
      document.querySelectorAll(".canvas-viewport").forEach((vp) => {
        vp.addEventListener("mousedown", (e) => {
          if (e.target.closest && e.target.closest(".node-group")) return;
          window.__infraLensPan = { vp, sx: e.clientX, sy: e.clientY, sl: vp.scrollLeft, st: vp.scrollTop };
        });
      });

      const bindSelect = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener("change", (e) => fn(e.target.value)); };
      bindSelect("deployment-profile", id => {
        clearTimeout(searchTimer);
        SPEC = assessmentView(SOURCE_SPEC, { profile: id });
        state.findingsPage = state.checklistPage = 0;
        state.sevFilter = state.repoFilter = state.ownerFilter = "all";
        state.searchQuery = "";
        state.checklistState = loadChecklistState();
        const p = SPEC.activeAssessment.profiles[0];
        if (id !== "all" && p.environment && SPEC.environments?.[p.environment]) {
          state.env = p.environment;
          state.activeViewId = null;
          state.selectedNode = SPEC.environments?.[state.env].nodes?.[0]?.id || null;
        }
        render();
      });
      bindSelect("sel-comp-a", (v) => { state.compareA = v; state.compareViewA = null; state.compareViewB = null; state.compareNodeId = null; render(); });
      bindSelect("sel-comp-b", (v) => { state.compareB = v; state.compareViewA = null; state.compareViewB = null; state.compareNodeId = null; render(); });
      const table = document.getElementById("findings-page");
      const checklist = document.getElementById("checklist-page");
      function resetResults() {
        clearTimeout(searchTimer);
        state.findingsPage = 0;
        table.innerHTML = renderFindingsPage();
      }
      bindSelect("sev-filter", v => { state.sevFilter = v; resetResults(); });
      bindSelect("repo-filter", v => { state.repoFilter = v; resetResults(); });
      bindSelect("owner-filter", v => { state.ownerFilter = v; resetResults(); });
      document.getElementById("finding-search")?.addEventListener("input", e => {
        state.searchQuery = e.target.value;
        state.findingsPage = 0;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(resetResults, 120);
      });

      table?.addEventListener("toggle", e => {
        const group = e.target;
        if (!group.matches("details[data-sites]")) return;
        group.querySelector(".site-page").innerHTML = group.open ? siteList(Number(group.dataset.sites), 0) : "";
      }, true);

      function bindPager(container, field, draw) {
        container?.addEventListener("click", e => {
          const button = e.target.closest("button[data-page]");
          if (!button) return;
          const group = button.closest("details[data-sites]");
          const target = group ? group.querySelector(".site-page") : container;
          const page = Number(button.dataset.page);
          if (group) {
            target.innerHTML = siteList(Number(group.dataset.sites), page);
          } else {
            if (container === table) clearTimeout(searchTimer);
            state[field] = page;
            target.innerHTML = draw();
          }
          const next = target.querySelector('[data-pager="' + button.dataset.pager + '"]:enabled');
          (next || target.querySelector("button:enabled"))?.focus({ preventScroll: true });
        });
      }
      bindPager(table, "findingsPage", renderFindingsPage);
      bindPager(checklist, "checklistPage", renderChecklistPage);
      checklist?.addEventListener("change", e => {
        const el = e.target;
        if (!el.matches("[data-check]")) return;
        state.checklistState[el.dataset.check] = el.checked;
        saveChecklistState();
        const label = el.closest("label").querySelector(".check-label");
        label.style.textDecoration = el.checked ? "line-through" : "";
        label.style.opacity = el.checked ? "0.6" : "";
      });

      // Partial live DOM updates for sliders (preserves pointer capture while dragging!)
      const updateCapLive = () => {
        const box = document.getElementById("cap-result-box");
        if (box) box.innerHTML = renderCapResultInner(simulateCapacity(SPEC, state.cap));
      };
      const updateCostLive = () => {
        const res = estimateCost(SPEC, state.cost);
        const box = document.getElementById("cost-result-box");
        if (box) box.innerHTML = renderCostResultInner(res);
        const badge = document.getElementById("cost-total-badge");
        if (badge) badge.textContent = costHeadline(res);
        const headline = document.getElementById("cost-headline");
        if (headline) headline.textContent = costHeadline(res);
        document.querySelectorAll('[data-action="cost-scenario"]').forEach((btn) => {
          btn.classList.toggle("active", Boolean(state.cost.scenario) && btn.dataset.val === state.cost.scenario);
        });
      };
      const updateValLabel = (key, val) => {
        const lbl = document.querySelector('[data-val-for="' + key + '"]');
        if (lbl) lbl.textContent = val + " " + (lbl.dataset.unit || "");
      };

      const bindCapRange = (id, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("input", (e) => {
          const v = Number(e.target.value);
          fn(v);
          updateValLabel(id, v);
          updateCapLive();
        });
      };
      bindCapRange("cap-api", (v) => { state.cap.apiPool = v; });
      bindCapRange("cap-worker", (v) => { state.cap.workerPool = v; });
      bindCapRange("cap-job", (v) => { state.cap.jobPool = v; });
      bindCapRange("cap-rps", (v) => { state.cap.rps = v; });
      bindCapRange("cap-dur", (v) => { state.cap.avgDurationMs = v; });
      bindCapRange("cap-burst", (v) => { state.cap.burstFactor = v; });
      bindCapRange("cap-q", (v) => { state.cap.queueWorkers = v; });
      bindCapRange("cap-svc", (v) => { state.cap.serviceCount = v; });
      bindCapRange("cap-rep", (v) => { state.cap.replicasPerService = v; });
      bindCapRange("cap-cpu", (v) => { state.cap.cpuPerPod = v; });
      bindCapRange("cap-surge", (v) => { state.cap.surgePct = v; });
      bindCapRange("cap-demand", (v) => { state.cap.demand = v; });
      bindCapRange("cap-mult", (v) => { state.cap.burstMultiplier = v; });

      // Managed Cost sliders / toggles
      const bindCostRange = (id, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("input", (e) => {
          const v = Number(e.target.value);
          fn(v);
          updateValLabel(id, v);
          updateCostLive();
        });
      };
      // A modeled peak and a billed quantity can differ. Link them only for an explicitly shared fleet.
      function bindCounts(capId, capKey, costId, costKey) {
        function mirror(id, value) {
          const slider = document.getElementById(id);
          if (!slider) return;
          slider.max = Math.max(Number(slider.max), value);
          slider.value = value;
          updateValLabel(id, value);
        }
        bindCapRange(capId, v => {
          state.cap[capKey] = v;
          if (!linkedCounts()) return;
          state.cost[costKey] = v;
          mirror(costId, v);
          updateCostLive();
        });
        bindCostRange(costId, v => {
          state.cost[costKey] = v;
          if (!linkedCounts()) return;
          state.cap[capKey] = v;
          mirror(capId, v);
          updateCapLive();
        });
      }
      bindCounts("cap-inst", "maxInstances", "cost-api-inst", "apiInstances");
      bindCounts("cap-winst", "workerInstances", "cost-worker-inst", "workerInstances");
      bindCostRange("cost-hours", (v) => { state.cost.activeHours = v; });
      bindCostRange("cost-storage", (v) => { state.cost.storageGb = v; });
      bindCostRange("cost-units", (v) => { state.cost.unitCount = v; });
      const bindToggle = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener("change", (e) => { fn(e.target.checked); updateCostLive(); }); };
      bindToggle("cost-waf", (v) => { state.cost.wafEnabled = v; });
      bindToggle("cost-cdn", (v) => { state.cost.cdnFrontend = v; });
      bindToggle("cost-obs", (v) => { state.cost.observabilityEnabled = v; });
      bindSelect("cost-queue", (v) => { state.cost.queueMode = v; updateCostLive(); });
      bindSelect("cost-stg", (v) => { state.cost.stagingMode = v; updateCostLive(); });

      // Formula Cost dimensions
      document.querySelectorAll("[data-cost-dim]").forEach((el) => {
        const dimId = el.dataset.costDim;
        const ev = el.type === "range" ? "input" : "change";
        el.addEventListener(ev, () => {
          const v = el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value;
          state.cost[dimId] = v;
          if (el.type === "range") updateValLabel("dim-" + dimId, v);
          updateCostLive();
        });
      });
    }

    window.__infraLens = {
      buildStandaloneTopologySvg,
      exportTopologySvgFile,
      exportTopologyPngFile,
      runBlastRadius,
      toggleBlastMode,
      getState: () => state,
      hasCoreBlastRadius: () => typeof computeBlastRadius === "function",
    };

    render();
  })();
  </script>
</body>
</html>`;
}
