import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CORE_SOURCE = readFileSync(resolve(__dirname, "core.mjs"), "utf8")
  .replace(/^export\s+(?=(?:const|function|let|var|class)\b)/gm, "");

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Renders a 100% offline, zero-CDN, standalone visual Infra Studio HTML file
 * from ANY project's infra-spec JSON (v1 or v2, ES or EN, any cloud/stack).
 *
 * Single Source of Truth: embeds `src/core.mjs` directly so Capacity, Cost, Diff,
 * Ticket generation, and Markdown export are mathematically identical to CLI & MCP.
 */
export function renderStudioHtml(spec) {
  const safeJson = JSON.stringify(spec).replace(/<\/script>/gi, "<\\/script>");
  const locale = String(spec.locale || spec.project?.locale || "en").toLowerCase().startsWith("es") ? "es" : "en";
  const title = `${spec.project?.name || "Project"} Infra Studio${spec.project?.org ? ` — ${spec.project.org}` : ""}`;

  return String.raw`<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      --background: #090c12;
      --content: #0c1018;
      --card: #121722;
      --card-elevated: #171e2d;
      --sidebar: #0d121b;
      --foreground: #edf2fa;
      --muted: #1a2233;
      --muted-foreground: #94a3b8;
      --border: #232f45;
      --primary: #3b82f6;
      --primary-fg: #dbeafe;
      --success: #22c55e;
      --success-fg: #86efac;
      --warning: #eab308;
      --warning-fg: #fde047;
      --error: #ef4444;
      --error-fg: #fca5a5;
      --destructive: #ef4444;
      --code-foreground: #93c5fd;
      --svg-node-bg: #131926;
      --svg-node-top: #182133;
      --svg-node-bot: #101622;
      --svg-pill-bg: #0b1019;
      --svg-zone-top: rgba(59, 130, 246, 0.035);
      --svg-zone-bot: rgba(15, 23, 42, 0.015);
      --svg-zone-stroke: rgba(148, 163, 184, 0.22);
      --svg-title: #f8fafc;
      --svg-sub: #94a3b8;
      --shadow-card: 0 1px 2px rgba(0, 0, 0, 0.4), 0 10px 28px rgba(0, 0, 0, 0.28);
      --chart-1: #3b82f6;
      --chart-2: #06b6d4;
      --chart-3: #8b5cf6;
      --chart-4: #f59e0b;
      --chart-5: #ec4899;
      --chart-6: #10b981;
      --radius: 11px;
      --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    [data-theme="light"] {
      --background: #f5f7fb;
      --content: #eef2f8;
      --card: #ffffff;
      --card-elevated: #ffffff;
      --sidebar: #f8fafc;
      --foreground: #0f172a;
      --muted: #e8eef7;
      --muted-foreground: #475569;
      --border: #d5deec;
      --primary: #2563eb;
      --primary-fg: #1e40af;
      --success: #16a34a;
      --success-fg: #166534;
      --warning: #ca8a04;
      --warning-fg: #854d0e;
      --error: #dc2626;
      --error-fg: #991b1b;
      --destructive: #dc2626;
      --code-foreground: #1d4ed8;
      --svg-node-bg: #ffffff;
      --svg-node-top: #ffffff;
      --svg-node-bot: #f8fafc;
      --svg-pill-bg: #ffffff;
      --svg-zone-top: rgba(37, 99, 235, 0.04);
      --svg-zone-bot: rgba(15, 23, 42, 0.015);
      --svg-zone-stroke: rgba(71, 85, 105, 0.26);
      --svg-title: #0f172a;
      --svg-sub: #475569;
      --shadow-card: 0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px rgba(15, 23, 42, 0.06);
    }
    *, *::before, *::after { box-sizing: border-box; }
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
    .tabs { display: flex; flex-wrap: wrap; gap: 6px; border-top: 1px solid var(--border); padding-top: 10px; }
    .tab-btn {
      padding: 6px 12px; border-radius: 7px; font-size: 12.5px; font-weight: 600;
      border: 1px solid transparent; background: transparent; color: var(--muted-foreground);
    }
    .tab-btn:hover { color: var(--foreground); background: var(--muted); }
    .tab-btn.active {
      background: color-mix(in srgb, var(--primary) 16%, transparent);
      color: var(--foreground);
      border-color: color-mix(in srgb, var(--primary) 45%, transparent);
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
      display: inline-flex; align-items: center; padding: 3px; gap: 3px;
      background: var(--sidebar); border: 1px solid var(--border); border-radius: 9px;
    }
    .toolbar-group .btn { border: none; background: transparent; padding: 5px 9px; }
    .toolbar-group .btn:hover { background: var(--muted); }

    /* Badges & Status */
    .badge {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600;
      white-space: nowrap; line-height: 1.4;
    }
    .badge-critical { background: color-mix(in srgb, var(--error) 14%, transparent); color: var(--error-fg); border: 1px solid color-mix(in srgb, var(--error) 45%, transparent); }
    .badge-high, .badge-warn { background: color-mix(in srgb, var(--warning) 15%, transparent); color: var(--warning-fg); border: 1px solid color-mix(in srgb, var(--warning) 45%, transparent); }
    .badge-medium, .badge-primary { background: color-mix(in srgb, var(--primary) 14%, transparent); color: var(--primary-fg); border: 1px solid color-mix(in srgb, var(--primary) 40%, transparent); }
    .badge-low { background: color-mix(in srgb, var(--muted-foreground) 14%, transparent); color: var(--muted-foreground); border: 1px solid color-mix(in srgb, var(--muted-foreground) 35%, transparent); }
    .badge-ok { background: color-mix(in srgb, var(--success) 14%, transparent); color: var(--success-fg); border: 1px solid color-mix(in srgb, var(--success) 42%, transparent); }
    .kbd { font-family: var(--font-mono); font-size: 10px; padding: 1px 5px; border-radius: 4px; border: 1px solid var(--border); background: var(--sidebar); color: var(--muted-foreground); }
    .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex-shrink: 0; }

    /* KPI Strip */
    .kpi {
      position: relative; overflow: hidden;
      background: var(--sidebar); border: 1px solid var(--border); border-radius: 9px;
      padding: 8px 13px; min-width: 108px;
    }
    .kpi::before { content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2px; background: var(--kpi-accent, var(--border)); opacity: 0.85; }
    .kpi-label { font-size: 10.5px; color: var(--muted-foreground); text-transform: uppercase; letter-spacing: .05em; font-weight: 600; }
    .kpi-val { font-size: 17px; font-weight: 800; margin-top: 2px; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }

    /* Banner */
    .banner { border-radius: 8px; padding: 10px 14px; font-size: 12.5px; border: 1px solid var(--border); }
    .banner-warning { background: color-mix(in srgb, var(--warning) 10%, var(--card)); border-color: color-mix(in srgb, var(--warning) 40%, transparent); }
    .banner-ok { background: color-mix(in srgb, var(--success) 10%, var(--card)); border-color: color-mix(in srgb, var(--success) 40%, transparent); }
    .banner-critical { background: color-mix(in srgb, var(--error) 10%, var(--card)); border-color: color-mix(in srgb, var(--error) 40%, transparent); }

    /* Topology SVG Canvas */
    .canvas-wrap {
      position: relative;
      background-color: var(--content);
      background-image:
        radial-gradient(ellipse at 50% 0%, color-mix(in srgb, var(--primary) 7%, transparent), transparent 65%),
        radial-gradient(color-mix(in srgb, var(--border) 90%, transparent) 1px, transparent 1px);
      background-size: 100% 100%, 20px 20px;
      border: 1px solid var(--border);
      border-radius: 11px;
      overflow: hidden;
    }
    .canvas-viewport { width: 100%; overflow: auto; cursor: grab; }
    .canvas-viewport:active { cursor: grabbing; }
    .canvas-svg { display: block; width: 100%; height: auto; transform-origin: 0 0; transition: transform .12s ease-out; }
    .node-group { cursor: pointer; transition: opacity 0.16s ease; }
    .node-group:hover .node-rect { stroke-width: 2.3px; }
    .edge-group { transition: opacity 0.16s ease; }
    .canvas-svg.has-hover .node-group:not(.is-hot) { opacity: 0.34; }
    .canvas-svg.has-hover .edge-group:not(.is-hot) { opacity: 0.15 !important; }
    .edge-flow { stroke-dasharray: 6 5; animation: flowDash 1.4s linear infinite; }
    @keyframes flowDash { to { stroke-dashoffset: -22; } }
    .pulse-ring { animation: pulseRing 2.1s ease-out infinite; transform-box: fill-box; transform-origin: center; }
    @keyframes pulseRing { 0% { transform: scale(1); opacity: 0.75; } 100% { transform: scale(2.3); opacity: 0; } }

    /* Tables */
    .table-wrap { width: 100%; overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th { text-align: left; padding: 9px 11px; background: var(--sidebar); color: var(--muted-foreground); font-size: 11px; text-transform: uppercase; letter-spacing: .04em; border-bottom: 1px solid var(--border); white-space: nowrap; }
    td { padding: 9px 11px; border-bottom: 1px solid color-mix(in srgb, var(--border) 65%, transparent); vertical-align: top; }
    tr:last-child td { border-bottom: none; }
    tr:hover td { background: color-mix(in srgb, var(--muted) 45%, transparent); }

    /* Bars */
    .bar-track { height: 10px; border-radius: 999px; background: var(--muted); overflow: hidden; display: flex; }
    .bar-fill { height: 100%; transition: width .2s ease; }

    /* Markdown Prose */
    .md-prose h1 { font-size: 1.35rem; font-weight: 800; margin: 0 0 .8rem; }
    .md-prose h2 { font-size: 1.08rem; font-weight: 700; margin: 1.4rem 0 .55rem; padding-bottom: .35rem; border-bottom: 1px solid var(--border); }
    .md-prose h3 { font-size: .95rem; font-weight: 700; margin: 1rem 0 .35rem; color: #cbd5e1; }
    .md-prose p { margin: 0 0 .65rem; }
    .md-prose ul, .md-prose ol { margin: .35rem 0 .8rem 1.3rem; padding: 0; }
    .md-prose li { margin-bottom: .3rem; }
    .md-prose code { font-size: 12px; padding: 1px 5px; border-radius: 4px; background: color-mix(in srgb, var(--muted-foreground) 15%, transparent); color: var(--code-foreground); }
    .md-prose pre { font-size: 12px; padding: 10px 12px; border-radius: 8px; background: var(--sidebar); border: 1px solid var(--border); overflow-x: auto; margin: .65rem 0; }
    .md-prose pre code { background: transparent; padding: 0; color: #e2e8f0; }
    .md-prose blockquote { border-left: 3px solid var(--primary); background: color-mix(in srgb, var(--primary) 9%, transparent); padding: 8px 12px; border-radius: 0 6px 6px 0; margin: .7rem 0; }
    .md-prose table { margin: .75rem 0; border: 1px solid var(--border); border-radius: 6px; }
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
  <div id="app" class="shell"></div>
  <div id="toast" class="toast"></div>

  <script>
  (function () {
    "use strict";

    // ===== Embedded Pure Core Engine (Single Source of Truth with CLI & MCP) =====
    ${CORE_SOURCE}

    // ===== Loaded Project Spec (Mutable for runtime Import JSON) =====
    let SPEC = ${safeJson};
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
        modeSingle: "Single View",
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
        compareFlip: "Flip A ⇄ B (Full Size)",
        compareStacked: "Stacked 100%",
        compareSide: "Side by Side",
        exportDiffJson: "Export ADR Diff JSON",
        copyAdrPrompt: "Copy Agent ADR Prompt",
        exportEnvJson: "Export Active Env JSON",
        diffTitle: "Architectural Diff",
        addedNodes: "Added Nodes",
        removedNodes: "Removed Nodes",
        changedNodes: "Modified Components",
        edgeChanges: "Edge / Route Changes",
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
        modeSingle: "Vista Única",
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
        compareFlip: "Flip A ⇄ B (Tamaño Real)",
        compareStacked: "Apilado 100%",
        compareSide: "Lado a Lado",
        exportDiffJson: "Exportar ADR Diff JSON",
        copyAdrPrompt: "Copiar Prompt Agente ADR",
        exportEnvJson: "Exportar Entorno JSON",
        diffTitle: "Diferencias Arquitectónicas",
        addedNodes: "Nodos Nuevos",
        removedNodes: "Nodos Eliminados",
        changedNodes: "Componentes Modificados",
        edgeChanges: "Cambios en Enlaces / Rutas",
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
      },
    };
    let T = UI_I18N[LOCALE] || UI_I18N.en;

    let ENV_KEYS = Object.keys(SPEC.environments || {});
    let CM = normalizeCapacityModel(SPEC);
    let COST_M = SPEC.costModel || {};
    let IS_FORMULA_COST = COST_M.mode === "formula" || (Array.isArray(COST_M.lineItems) && COST_M.lineItems.length > 0);

    function loadChecklistState() {
      const base = Object.fromEntries((SPEC.checklist || []).map((c) => [c.id, Boolean(c.done)]));
      try {
        const saved = JSON.parse(localStorage.getItem("infra-lens-chk:" + (SPEC.project?.id || "default")) || "{}");
        return { ...base, ...saved };
      } catch {
        return base;
      }
    }

    function saveChecklistState() {
      try {
        localStorage.setItem("infra-lens-chk:" + (SPEC.project?.id || "default"), JSON.stringify(state.checklistState));
      } catch {}
    }

    const _hp = new URLSearchParams(String(window.location.hash || "").replace(/^#/, ""));
    const _initTab = _hp.get("tab") && UI_I18N.en.tabs[_hp.get("tab")] ? _hp.get("tab") : "topology";
    const _initEnv = _hp.get("env") && SPEC.environments[_hp.get("env")] ? _hp.get("env") : (SPEC.defaultEnv && SPEC.environments[SPEC.defaultEnv] ? SPEC.defaultEnv : ENV_KEYS[0]);

    const state = {
      tab: _initTab,
      env: _initEnv,
      selectedNode: SPEC.defaultNode && (SPEC.environments[_initEnv]?.nodes || []).some((n) => n.id === SPEC.defaultNode) ? SPEC.defaultNode : (SPEC.environments[_initEnv]?.nodes?.[0]?.id || null),
      flow: "all",
      labelMode: "all",
      zoom: 1,
      compareMode: _hp.get("compare") === "1",
      compareA: ENV_KEYS[0],
      compareB: ENV_KEYS[ENV_KEYS.length - 1],
      compareLayout: _hp.get("layout") || "flip",
      compareFlipSide: _hp.get("side") || "B",
      sevFilter: "all",
      repoFilter: "all",
      searchQuery: "",
      checklistState: loadChecklistState(),
      cap: { ...(CM.current || {}), tier: CM.current?.tier || CM.tiers[0]?.id },
      cost: initCostState(),
    };

    function reloadSpec(nextSpec) {
      SPEC = nextSpec;
      LOCALE = getLocale(SPEC);
      T = UI_I18N[LOCALE] || UI_I18N.en;
      ENV_KEYS = Object.keys(SPEC.environments || {});
      CM = normalizeCapacityModel(SPEC);
      COST_M = SPEC.costModel || {};
      IS_FORMULA_COST = COST_M.mode === "formula" || (Array.isArray(COST_M.lineItems) && COST_M.lineItems.length > 0);
      state.env = SPEC.defaultEnv && SPEC.environments[SPEC.defaultEnv] ? SPEC.defaultEnv : ENV_KEYS[0];
      state.selectedNode = SPEC.defaultNode || (SPEC.environments[state.env]?.nodes?.[0]?.id || null);
      state.compareA = ENV_KEYS[0];
      state.compareB = ENV_KEYS[ENV_KEYS.length - 1];
      state.compareMode = false;
      state.flow = "all";
      state.zoom = 1;
      state.sevFilter = "all";
      state.repoFilter = "all";
      state.searchQuery = "";
      state.checklistState = loadChecklistState();
      state.cap = { ...(CM.current || {}), tier: CM.current?.tier || CM.tiers[0]?.id };
      state.cost = initCostState();
      document.documentElement.lang = LOCALE;
      render();
    }

    function initCostState() {
      const sc0 = (COST_M.scenarios || [])[0] || {};
      if (IS_FORMULA_COST) {
        const out = { tier: sc0.tier || CM.current?.tier || CM.tiers[0]?.id, scenario: sc0.id || null };
        for (const d of COST_M.dimensions || []) {
          out[d.id] = sc0[d.id] !== undefined ? sc0[d.id] : d.default;
        }
        return out;
      }
      const rec = CM.recommended || CM.current || {};
      return {
        scenario: sc0.id || null,
        tier: sc0.tier || rec.tier || CM.tiers[0]?.id,
        apiInstances: Number(sc0.apiInstances ?? sc0.inst ?? rec.maxInstances ?? 1),
        apiCpu: Number(sc0.apiCpu ?? 1),
        workerInstances: sc0.workerInstances !== undefined ? Number(sc0.workerInstances) : (String(sc0.wSel || "").includes(":") ? Number(String(sc0.wSel).split(":")[0]) : Number(rec.workerInstances ?? 1)),
        workerVcpu: Number(sc0.workerVcpu ?? (String(sc0.wSel || "").split(":")[1] || 1)),
        activeHours: Number(sc0.activeHours ?? sc0.sseHours ?? sc0.sse ?? 220),
        concurrentStreams: Number(sc0.concurrentStreams ?? sc0.streams ?? 30),
        storageGb: Number(sc0.storageGb ?? sc0.ssd ?? COST_M.defaultStorageGb ?? 20),
        unitCount: Number(sc0.unitCount ?? sc0.orgs ?? 15),
        queueMode: String(sc0.queueMode ?? sc0.valkey ?? (COST_M.hasQueue === false ? "none" : "base")),
        stagingMode: String(sc0.stagingMode ?? sc0.stg ?? "off"),
        cdnFrontend: sc0.cdnFrontend !== undefined ? Boolean(sc0.cdnFrontend) : sc0.gcs !== undefined ? Boolean(sc0.gcs) : true,
        wafEnabled: sc0.wafEnabled !== undefined ? Boolean(sc0.wafEnabled) : sc0.armor !== undefined ? Boolean(sc0.armor) : false,
        observabilityEnabled: sc0.observabilityEnabled !== undefined ? Boolean(sc0.observabilityEnabled) : sc0.obs !== undefined ? Boolean(sc0.obs) : true,
      };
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
      const hay = ((n.id || "") + " " + (n.label || "") + " " + (n.sub || "") + " " + (n.role || "")).toLowerCase();
      let p = '<rect x="2" y="3" width="10" height="4" rx="1"/><rect x="2" y="8" width="10" height="4" rx="1"/>'; // compute/server
      if (/pg|sql|db|postgres|mysql|dynamo|mongo|data|storage/.test(hay) && !/cdn|bucket/.test(hay)) {
        p = '<ellipse cx="7" cy="3.5" rx="4.5" ry="1.8"/><path d="M2.5 3.5v7c0 1 2 1.8 4.5 1.8s4.5-.8 4.5-1.8v-7"/><path d="M2.5 7c0 1 2 1.8 4.5 1.8s4.5-.8 4.5-1.8"/>';
      } else if (/queue|valkey|redis|sqs|kafka|bus|rabbit|bull/.test(hay)) {
        p = '<polygon points="7,1.8 12.5,4.8 7,7.8 1.5,4.8"/><polyline points="1.5,8.2 7,11.2 12.5,8.2"/>';
      } else if (/kms|secret|iam|auth|vault|key/.test(hay)) {
        p = '<circle cx="5" cy="7.5" r="2.5"/><path d="M7.3 7.5H12.5v2M10.5 7.5v1.6"/>';
      } else if (/alb|waf|proxy|nginx|envoy|traefik|edge|armor|tunnel|gateway/.test(hay)) {
        p = '<path d="M7 1.5l4.8 2v3.6c0 3-2 4.8-4.8 5.8-2.8-1-4.8-2.8-4.8-5.8V3.5z"/>';
      } else if (/browser|spa|web|cdn|client|frontend|telegram|external/.test(hay)) {
        p = '<circle cx="7" cy="7" r="5.2"/><path d="M1.8 7h10.4M7 1.8c1.6 1.5 2.4 3.3 2.4 5.2S8.6 10.7 7 12.2M7 1.8C5.4 3.3 4.6 5.1 4.6 7s.8 3.7 2.4 5.2"/>';
      } else if (/worker|job|migrate|ci|github|terraform/.test(hay)) {
        p = '<polyline points="2.5,4.5 5.5,7 2.5,9.5"/><line x1="6.8" y1="9.5" x2="11.5" y2="9.5"/>';
      }
      return '<g transform="translate(' + x + ',' + y + ')" fill="none" stroke="' + color + '" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" opacity="0.9">' + p + '</g>';
    }

    function renderTopologySvg(envKey, opts = {}) {
      const env = SPEC.environments[envKey];
      if (!env) return "";
      const vb = env.viewBox || "0 0 1200 600";
      const nodes = env.nodes || [];
      const edges = env.edges || [];
      const nodeMap = new Map(nodes.map((n) => [n.id, n]));
      const activeFlow = opts.flow || "all";
      const selectedId = opts.selectedNode || null;
      const diffTags = opts.diffTags || {}; // nodeId -> "NEW" | "REMOVED" | "CHANGED"
      const uid = opts.uid || envKey;

      const defs = [
        '<defs>',
        '<linearGradient id="node-grad-' + uid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--svg-node-top)"/><stop offset="100%" stop-color="var(--svg-node-bot)"/></linearGradient>',
        '<linearGradient id="zone-grad-' + uid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--svg-zone-top)"/><stop offset="100%" stop-color="var(--svg-zone-bot)"/></linearGradient>',
        '<filter id="node-shadow-' + uid + '" x="-12%" y="-12%" width="124%" height="132%"><feDropShadow dx="0" dy="3" stdDeviation="4" flood-color="#020617" flood-opacity="0.24"/></filter>',
        '<filter id="sel-glow-' + uid + '" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="4" stdDeviation="7" flood-color="#3b82f6" flood-opacity="0.38"/></filter>',
        '<filter id="pill-shadow-' + uid + '" x="-15%" y="-20%" width="130%" height="150%"><feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="#020617" flood-opacity="0.32"/></filter>',
        '<marker id="arr-def-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#64748b"/></marker>',
        '<marker id="arr-ok-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#22c55e"/></marker>',
        '<marker id="arr-warn-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#eab308"/></marker>',
        '<marker id="arr-crit-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#ef4444"/></marker>',
        '<marker id="arr-pri-' + uid + '" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#3b82f6"/></marker>',
        '</defs>',
      ].join("");

      const zonesSvg = (env.zones || []).map((z) => {
        const zLblW = Math.min(z.w - 20, Math.max(76, (z.label || "").length * 6.8 + 18));
        return '<g><rect x="' + z.x + '" y="' + z.y + '" width="' + z.w + '" height="' + z.h + '" rx="14" fill="url(#zone-grad-' + uid + ')" stroke="var(--svg-zone-stroke)" stroke-dasharray="4 4"/>' +
          '<rect x="' + (z.x + 10) + '" y="' + (z.y + 8) + '" width="' + zLblW + '" height="19" rx="6" fill="var(--svg-pill-bg)" stroke="var(--svg-zone-stroke)" stroke-width="0.8"/>' +
          '<text x="' + (z.x + 19) + '" y="' + (z.y + 20.5) + '" fill="var(--svg-sub)" font-size="9.5" font-weight="700" letter-spacing="0.08em">' + esc(z.label) + '</text></g>';
      }).join("");

      const edgesSvg = edges.map((e) => {
        const a = nodeMap.get(e.from);
        const b = nodeMap.get(e.to);
        if (!a || !b) return "";
        const matchFlow = activeFlow === "all" || (e.flows || []).includes(activeFlow);
        const opacity = matchFlow ? 0.96 : 0.14;
        const tone = e.tone || "default";
        const stroke = (tone === "critical" || tone === "error") ? "#ef4444" : tone === "warn" ? "#eab308" : tone === "ok" ? "#22c55e" : tone === "primary" ? "#3b82f6" : "#64748b";
        const marker = (tone === "critical" || tone === "error") ? "arr-crit" : tone === "warn" ? "arr-warn" : tone === "ok" ? "arr-ok" : tone === "primary" ? "arr-pri" : "arr-def";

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

        const showLabel = e.label && (opts.labelMode !== "compact" || matchFlow && activeFlow !== "all" || tone !== "default");
        const pillW = e.label ? Math.max(66, e.label.length * 6.5 + 18) : 0;
        const labelSvg = showLabel
          ? '<g filter="url(#pill-shadow-' + uid + ')"><rect x="' + (lx - pillW / 2) + '" y="' + (ly - 10.5) + '" width="' + pillW + '" height="21" rx="6.5" fill="var(--svg-pill-bg)" stroke="' + stroke + '" stroke-opacity="0.62" stroke-width="1"/>' +
            '<text x="' + lx + '" y="' + (ly + 3.5) + '" text-anchor="middle" fill="var(--svg-title)" font-size="10.2" font-weight="600">' + esc(e.label) + '</text></g>'
          : "";

        return '<g class="edge-group" data-from="' + esc(e.from) + '" data-to="' + esc(e.to) + '" opacity="' + opacity + '">' +
          '<path d="' + pathD + '" fill="none" stroke="' + stroke + '" stroke-width="' + (matchFlow && activeFlow !== "all" ? 2.2 : 1.75) + '" ' +
          (e.dashed ? 'class="edge-flow"' : '') + ' marker-end="url(#' + marker + '-' + uid + ')" stroke-linejoin="round" stroke-linecap="round"/>' +
          labelSvg + '</g>';
      }).join("");

      const nodesSvg = nodes.map((n) => {
        const isSel = selectedId === n.id;
        const c = statusColor(n.status);
        const dt = diffTags[n.id];
        const diffBadge = dt
          ? '<g><rect x="' + (n.x + n.w - 64) + '" y="' + (n.y - 10) + '" width="62" height="18" rx="5" fill="' +
            (dt === "NEW" ? "#15803d" : dt === "REMOVED" ? "#b91c1c" : "#1d4ed8") + '"/>' +
            '<text x="' + (n.x + n.w - 33) + '" y="' + (n.y + 2) + '" text-anchor="middle" fill="#fff" font-size="9.5" font-weight="700" letter-spacing="0.04em">' + dt + '</text></g>'
          : "";

        const badgeSvg = n.badge
          ? '<rect x="' + (n.x + 12) + '" y="' + (n.y + n.h - 26) + '" width="' + Math.min(n.w - 24, Math.max(72, n.badge.length * 6.4 + 16)) + '" height="18" rx="5" fill="color-mix(in srgb, ' + c + ' 12%, transparent)" stroke="' + c + '" stroke-opacity="0.45"/>' +
            '<text x="' + (n.x + 19) + '" y="' + (n.y + n.h - 13.5) + '" fill="' + c + '" font-size="9.8" font-weight="600">' + esc(n.badge) + '</text>'
          : "";

        const pulseSvg = n.status === "critical"
          ? '<circle class="pulse-ring" cx="' + (n.x + n.w - 14) + '" cy="' + (n.y + 18) + '" r="4" fill="none" stroke="' + c + '" stroke-width="1.5"/>'
          : "";

        const cardFilter = isSel ? ' filter="url(#sel-glow-' + uid + ')"' : ' filter="url(#node-shadow-' + uid + ')"';
        const cardDash = dt === "REMOVED" ? ' stroke-dasharray="5 3"' : '';
        const cardOpacity = dt === "REMOVED" ? ' opacity="0.72"' : '';

        return '<g class="node-group" data-node="' + esc(n.id) + '" data-env="' + esc(envKey) + '"' + cardFilter + cardOpacity + '>' +
          '<rect class="node-rect" x="' + n.x + '" y="' + n.y + '" width="' + n.w + '" height="' + n.h + '" rx="11" fill="url(#node-grad-' + uid + ')" stroke="' + (isSel ? "var(--primary)" : c) + '" stroke-width="' + (isSel ? 2.4 : 1.35) + '" stroke-opacity="' + (isSel ? 1 : 0.72) + '"' + cardDash + '/>' +
          '<rect x="' + n.x + '" y="' + (n.y + 8) + '" width="3.5" height="' + (n.h - 16) + '" rx="2" fill="' + c + '"/>' +
          '<rect x="' + (n.x + 11) + '" y="' + (n.y + 10) + '" width="22" height="22" rx="6" fill="color-mix(in srgb, ' + c + ' 13%, transparent)" stroke="' + c + '" stroke-opacity="0.32" stroke-width="0.9"/>' +
          nodeCategoryIcon(n, n.x + 15, n.y + 14, c) +
          pulseSvg +
          '<circle cx="' + (n.x + n.w - 14) + '" cy="' + (n.y + 18) + '" r="4" fill="' + c + '"/>' +
          '<text x="' + (n.x + 39) + '" y="' + (n.y + 24.5) + '" fill="var(--svg-title)" font-size="12" font-weight="700" letter-spacing="-0.01em">' + esc(n.label) + '</text>' +
          '<text x="' + (n.x + 13) + '" y="' + (n.y + 46) + '" fill="var(--svg-sub)" font-size="10.4">' + esc(n.sub || "") + '</text>' +
          badgeSvg + diffBadge + '</g>';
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

    function renderHeader() {
      const fSummary = queryFindings(SPEC).summary;
      const activeEnv = SPEC.environments[state.env] || {};
      const costPreview = estimateCost(SPEC, state.cost);
      const costDisplay = SPEC.project?.costSummary || ("~$" + costPreview.totalMonthlyUsd + "/mo");

      return '<header class="card col" style="gap:10px;">' +
        '<div class="row-between">' +
          '<div class="row" style="gap:12px;">' +
            '<div style="width:40px;height:40px;border-radius:11px;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg, color-mix(in srgb,var(--primary) 26%,transparent), color-mix(in srgb,var(--chart-2) 18%,transparent));border:1px solid color-mix(in srgb,var(--primary) 48%,transparent);box-shadow:0 0 22px color-mix(in srgb,var(--primary) 22%,transparent);">' +
              '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="var(--primary)" stroke-width="2"><rect x="2" y="3" width="8" height="7" rx="1.5"/><rect x="14" y="3" width="8" height="7" rx="1.5"/><rect x="8" y="14" width="8" height="7" rx="1.5"/><path d="M6 10v2a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-2"/><path d="M12 12v2"/></svg>' +
            '</div>' +
            '<div>' +
              '<div class="row" style="gap:8px;"><span class="lg" style="letter-spacing:-0.02em;">' + esc(SPEC.project?.name || "Project") + '</span><span class="badge badge-primary">' + T.studioTag + '</span>' +
              (SPEC.project?.org ? '<span class="xs muted">' + esc(SPEC.project.org) + '</span>' : '') + '</div>' +
              '<div class="xs muted">' + esc(SPEC.project?.subtitle || SPEC.project?.tagline || "") + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="row" style="gap:8px;">' +
            '<div class="kpi" style="--kpi-accent:var(--error);"><div class="kpi-label">' + T.kpiCritical + '</div><div class="kpi-val" style="color:var(--error);">' + fSummary.critical + '</div></div>' +
            '<div class="kpi" style="--kpi-accent:var(--warning);"><div class="kpi-label">' + T.kpiHigh + '</div><div class="kpi-val" style="color:var(--warning);">' + fSummary.high + '</div></div>' +
            '<div class="kpi" style="--kpi-accent:var(--primary);"><div class="kpi-label">' + T.kpiNodes + '</div><div class="kpi-val">' + (activeEnv.nodes || []).length + '</div></div>' +
            '<div class="kpi" style="--kpi-accent:var(--chart-2);"><div class="kpi-label">' + T.kpiCost + '</div><div class="kpi-val" style="color:var(--chart-2);">' + esc(costDisplay) + '</div></div>' +
            '<div class="toolbar-group">' +
              '<button class="btn btn-sm" data-action="toggle-theme" title="Toggle theme (T)">' + (currentTheme === "dark" ? "☀ Light" : "☾ Dark") + '</button>' +
              '<button class="btn btn-sm" data-action="import-spec">' + (LOCALE === "es" ? "Importar" : "Import") + '</button>' +
              '<button class="btn btn-sm" data-action="export-spec">' + (LOCALE === "es" ? "Exportar" : "Export") + '</button>' +
              '<input type="file" id="spec-file-input" accept=".json,application/json" class="hidden" />' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="row-between" style="border-top:1px solid var(--border);padding-top:10px;">' +
          '<nav class="tabs" style="border-top:none;padding-top:0;">' +
            Object.entries(T.tabs).map(([k, lbl]) =>
              '<button class="tab-btn' + (state.tab === k ? " active" : "") + '" data-tab="' + k + '">' + esc(lbl) + '</button>'
            ).join("") +
          '</nav>' +
          '<span class="xs muted" style="display:flex;align-items:center;gap:5px;"><span class="kbd">1-6</span><span class="kbd">T</span><span class="kbd">+/-</span><span class="kbd">/</span></span>' +
        '</div>' +
      '</header>';
    }

    function renderTopologyTab() {
      const env = SPEC.environments[state.env] || {};
      const flowKeys = Object.keys(SPEC.flowLabels || SPEC.flowDescriptions || { all: "All" });
      const node = (env.nodes || []).find((n) => n.id === state.selectedNode) || (env.nodes || [])[0];
      const linkedFindings = node ? (SPEC.findings || []).filter((f) => (f.nodeIds || []).includes(node.id)) : [];

      const topBar = '<div class="card row-between">' +
        '<div class="row" style="gap:8px;">' +
          '<button class="btn' + (!state.compareMode ? " active" : "") + '" data-action="set-compare" data-val="false">' + T.modeSingle + '</button>' +
          (ENV_KEYS.length > 1 ? '<button class="btn' + (state.compareMode ? " active" : "") + '" data-action="set-compare" data-val="true">' + T.modeCompare + '</button>' : '') +
          (!state.compareMode
            ? ENV_KEYS.map((k) => '<button class="btn btn-sm' + (state.env === k ? " active" : "") + '" data-action="set-env" data-val="' + esc(k) + '">' + esc(SPEC.environments[k].shortName || SPEC.environments[k].name || k) + '</button>').join("")
            : '<label class="xs muted">' + T.compareBase + ' <select class="select" id="sel-comp-a">' + ENV_KEYS.map((k) => '<option value="' + esc(k) + '"' + (state.compareA === k ? " selected" : "") + '>' + esc(SPEC.environments[k].shortName || k) + '</option>').join("") + '</select></label>' +
              '<label class="xs muted">' + T.compareTarget + ' <select class="select" id="sel-comp-b">' + ENV_KEYS.map((k) => '<option value="' + esc(k) + '"' + (state.compareB === k ? " selected" : "") + '>' + esc(SPEC.environments[k].shortName || k) + '</option>').join("") + '</select></label>'
          ) +
        '</div>' +
        '<div class="row" style="gap:6px;">' +
          (!state.compareMode
            ? '<button class="btn btn-sm" data-action="zoom" data-val="out">−</button>' +
              '<span class="xs mono muted">' + Math.round(state.zoom * 100) + '%</span>' +
              '<button class="btn btn-sm" data-action="zoom" data-val="in">+</button>' +
              '<button class="btn btn-sm" data-action="zoom" data-val="reset">' + T.zoomFit + '</button>' +
              '<button class="btn btn-sm" data-action="export-env">' + T.exportEnvJson + '</button>'
            : '<button class="btn btn-sm' + (state.compareLayout === "flip" ? " active" : "") + '" data-action="set-clayout" data-val="flip">' + T.compareFlip + '</button>' +
              '<button class="btn btn-sm' + (state.compareLayout === "stacked" ? " active" : "") + '" data-action="set-clayout" data-val="stacked">' + T.compareStacked + '</button>' +
              '<button class="btn btn-sm' + (state.compareLayout === "side" ? " active" : "") + '" data-action="set-clayout" data-val="side">' + T.compareSide + '</button>' +
              '<button class="btn btn-sm btn-primary" data-action="export-diff">' + T.exportDiffJson + '</button>' +
              '<button class="btn btn-sm" data-action="copy-adr-prompt">' + T.copyAdrPrompt + '</button>'
          ) +
        '</div>' +
      '</div>';

      if (state.compareMode && ENV_KEYS.length > 1) {
        const diff = diffEnvironments(SPEC, state.compareA, state.compareB);
        const tagsA = {};
        const tagsB = {};
        for (const n of diff.removedNodes) tagsA[n.id] = "REMOVED";
        for (const n of diff.addedNodes) tagsB[n.id] = "NEW";
        for (const n of diff.changedNodes) { tagsA[n.id] = "CHANGED"; tagsB[n.id] = "CHANGED"; }

        let canvasHtml = "";
        if (state.compareLayout === "flip") {
          const showingA = state.compareFlipSide === "A";
          const activeKey = showingA ? state.compareA : state.compareB;
          canvasHtml = '<div class="card col">' +
            '<div class="row-between">' +
              '<div class="row">' +
                '<button class="btn' + (showingA ? " active" : "") + '" data-action="set-flip" data-val="A">A: ' + esc(diff.fromEnv.name) + '</button>' +
                '<button class="btn' + (!showingA ? " active" : "") + '" data-action="set-flip" data-val="B">B: ' + esc(diff.toEnv.name) + '</button>' +
              '</div>' +
              '<span class="xs muted">+' + diff.summary.addedNodes + ' / -' + diff.summary.removedNodes + ' / Δ' + diff.summary.changedNodes + '</span>' +
            '</div>' +
            '<div class="canvas-wrap"><div class="canvas-viewport">' + renderTopologySvg(activeKey, { diffTags: showingA ? tagsA : tagsB, uid: "flip-" + activeKey }) + '</div></div>' +
          '</div>';
        } else {
          const cls = state.compareLayout === "side" ? "grid-compare-side" : "col";
          canvasHtml = '<div class="' + cls + '">' +
            '<div class="card col"><div class="row-between"><span class="semibold">A: ' + esc(diff.fromEnv.name) + '</span><span class="xs muted">' + diff.fromEnv.nodeCount + ' ' + T.kpiNodes.toLowerCase() + '</span></div>' +
            '<div class="canvas-wrap"><div class="canvas-viewport">' + renderTopologySvg(state.compareA, { diffTags: tagsA, uid: "cmp-a" }) + '</div></div></div>' +
            '<div class="card col"><div class="row-between"><span class="semibold">B: ' + esc(diff.toEnv.name) + '</span><span class="xs muted">' + diff.toEnv.nodeCount + ' ' + T.kpiNodes.toLowerCase() + '</span></div>' +
            '<div class="canvas-wrap"><div class="canvas-viewport">' + renderTopologySvg(state.compareB, { diffTags: tagsB, uid: "cmp-b" }) + '</div></div></div>' +
          '</div>';
        }

        const rationaleHtml = (diff.decisionRationale || []).length
          ? '<div class="card col"><div class="semibold">' + T.rationaleTitle + '</div>' +
            diff.decisionRationale.map((r) =>
              '<div class="subcard col" style="gap:6px;">' +
                '<div class="row-between"><span class="bold">' + esc(r.decision) + '</span><span class="badge badge-primary">' + esc(r.id) + '</span></div>' +
                '<div class="xs muted">' + T.whyDecision + '</div>' +
                '<ul class="sm" style="margin:0 0 4px 18px;">' + (r.why || []).map((w) => '<li>' + esc(w) + '</li>').join("") + '</ul>' +
                (r.hybridNuance ? '<div class="banner banner-ok sm"><strong>' + T.hybridNuance + '</strong> ' + esc(r.hybridNuance) + '</div>' : '') +
                ((r.tradeoffsAndCaveats || []).length ? '<div class="xs muted">' + T.tradeoffs + '</div><ul class="xs muted" style="margin:0 0 0 18px;">' + r.tradeoffsAndCaveats.map((c) => '<li>' + esc(c) + '</li>').join("") + '</ul>' : '') +
              '</div>'
            ).join("") + '</div>'
          : '';

        return topBar + canvasHtml +
          '<div class="card col">' +
            '<div class="row-between"><span class="bold">' + T.diffTitle + ': ' + esc(diff.fromEnv.key) + ' → ' + esc(diff.toEnv.key) + '</span>' +
              '<div class="row"><span class="badge badge-ok">+' + diff.summary.addedNodes + '</span><span class="badge badge-critical">-' + diff.summary.removedNodes + '</span><span class="badge badge-primary">Δ ' + diff.summary.changedNodes + '</span></div>' +
            '</div>' +
            '<div class="grid-3">' +
              '<div class="subcard col"><div class="semibold sm">' + T.addedNodes + ' / ' + T.removedNodes + '</div>' +
                (diff.addedNodes.map((n) => '<div class="xs"><span class="badge badge-ok">+</span> <strong>' + esc(n.label) + '</strong> <span class="muted">' + esc(n.sub) + '</span></div>').join("") +
                 diff.removedNodes.map((n) => '<div class="xs"><span class="badge badge-critical">−</span> <strong>' + esc(n.label) + '</strong> <span class="muted">' + esc(n.sub) + '</span></div>').join("") || '<div class="xs muted">' + T.noChanges + '</div>') +
              '</div>' +
              '<div class="subcard col"><div class="semibold sm">' + T.changedNodes + ' (' + diff.changedNodes.length + ')</div>' +
                (diff.changedNodes.map((c) => '<div class="xs"><strong>' + esc(c.label) + '</strong> <span class="muted">(' + esc(c.statusFrom) + ' → ' + esc(c.statusTo) + ')</span></div>').join("") || '<div class="xs muted">' + T.noChanges + '</div>') +
              '</div>' +
              '<div class="subcard col"><div class="semibold sm">' + T.edgeChanges + ' (' + (diff.addedEdges.length + diff.removedEdges.length + diff.changedEdges.length) + ')</div>' +
                (diff.addedEdges.map((e) => '<div class="xs"><span class="badge badge-ok">+</span> ' + esc(e.from) + ' → ' + esc(e.to) + ': ' + esc(e.label) + '</div>').join("") +
                 diff.removedEdges.map((e) => '<div class="xs"><span class="badge badge-critical">−</span> ' + esc(e.from) + ' → ' + esc(e.to) + ': ' + esc(e.label) + '</div>').join("") +
                 diff.changedEdges.map((e) => '<div class="xs"><span class="badge badge-primary">Δ</span> ' + esc(e.from) + ' → ' + esc(e.to) + ': ' + esc(e.labelTo) + '</div>').join("") || '<div class="xs muted">' + T.noChanges + '</div>') +
              '</div>' +
            '</div>' +
          '</div>' + rationaleHtml;
      }

      // Single Environment View
      const bannerTone = (env.bannerTone === "critical" || env.bannerTone === "error") ? "banner-critical" : env.bannerTone === "ok" ? "banner-ok" : "banner-warning";
      const flowBar = '<div class="row-between">' +
        '<div class="row" style="gap:6px;"><span class="xs muted">' + T.flowLabel + ':</span>' +
          flowKeys.map((fk) => '<button class="btn btn-sm' + (state.flow === fk ? " active" : "") + '" data-action="set-flow" data-val="' + esc(fk) + '">' + esc((SPEC.flowLabels && SPEC.flowLabels[fk]) || fk) + '</button>').join("") +
        '</div>' +
        '<div class="row xs muted" style="gap:10px;">' +
          '<button class="btn btn-sm" data-action="toggle-labels">' + T.labelsLabel + ': ' + (state.labelMode === "all" ? T.labelsAll : T.labelsCompact) + '</button>' +
          '<span class="row" style="gap:4px;"><span class="dot" style="background:var(--success);"></span>' + T.legendOk + '</span>' +
          '<span class="row" style="gap:4px;"><span class="dot" style="background:var(--warning);"></span>' + T.legendWarn + '</span>' +
          '<span class="row" style="gap:4px;"><span class="dot" style="background:var(--error);"></span>' + T.legendCritical + '</span>' +
        '</div>' +
      '</div>';

      const inspectorHtml = node
        ? '<aside class="card col" style="gap:10px;">' +
            '<div class="row-between"><div><div class="bold" style="font-size:15px;">' + esc(node.label) + '</div><div class="xs muted">' + esc(node.sub || "") + '</div></div>' +
              '<span class="badge badge-' + esc(node.status) + '">' + esc(node.status.toUpperCase()) + '</span></div>' +
            '<div class="subcard col" style="gap:6px;">' +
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
                ? linkedFindings.map((f) => '<div class="subcard col" style="gap:4px;"><div class="row-between"><span class="badge badge-' + esc(f.sev) + '">' + esc(f.id) + ' · ' + esc(f.sev) + '</span><span class="xs muted">' + esc(f.category) + '</span></div><div class="xs bold">' + esc(f.title) + '</div><div class="xs muted">' + esc(f.fix) + '</div></div>').join("")
                : '<div class="xs muted">' + T.noFindings + '</div>') +
            '</div>' +
          '</aside>'
        : '<aside class="card xs muted">' + T.inspectorHint + '</aside>';

      return topBar +
        (env.bannerText ? '<div class="banner ' + bannerTone + '"><strong>' + esc(env.name) + ':</strong> ' + esc(env.bannerText) + '</div>' : '') +
        '<div class="grid-topo">' +
          '<div class="card col">' + flowBar +
            '<div class="canvas-wrap"><div class="canvas-viewport">' +
              renderTopologySvg(state.env, { flow: state.flow, selectedNode: state.selectedNode, labelMode: state.labelMode, zoom: state.zoom, uid: "main" }) +
            '</div></div>' +
            '<div class="row-between xs muted"><span>' + esc((SPEC.flowDescriptions && SPEC.flowDescriptions[state.flow]) || T.inspectorHint) + '</span>' +
            '<span class="mono">' + (env.nodes || []).length + ' nodes · ' + (env.edges || []).length + ' edges</span></div>' +
          '</div>' +
          inspectorHtml +
        '</div>';
    }

    function renderCapResultInner(res) {
      const statusBadge = res.status === "OVERFLOW" ? "badge-critical" : res.status === "TIGHT" ? "badge-warn" : "badge-ok";
      const barColor = res.status === "OVERFLOW" ? "var(--error)" : res.status === "TIGHT" ? "var(--warning)" : "var(--success)";
      let segHtml = '<div class="bar-fill" style="width:' + Math.min(100, res.utilizationPct) + '%;background:' + barColor + ';"></div>';
      let legendHtml = "";
      if (res.kind === "connection-pool" && res.breakdown) {
        const denom = Math.max(res.maxCapacity, res.totalPeak, 1);
        const segs = [
          { lbl: "API ×2", val: res.breakdown.apiRollingConnections || 0, color: "var(--chart-1)" },
          { lbl: "Worker ×2", val: res.breakdown.workerRollingConnections || 0, color: "var(--chart-3)" },
          { lbl: "Job", val: res.breakdown.jobConnections || 0, color: "var(--chart-2)" },
        ].filter((s) => s.val > 0);
        segHtml = segs.map((s) => '<div class="bar-fill" style="width:' + ((s.val / denom) * 100).toFixed(1) + '%;background:' + (res.status === "OVERFLOW" ? "var(--error)" : s.color) + ';" title="' + s.lbl + ': ' + s.val + '"></div>').join("");
        legendHtml = '<div class="row xs muted num" style="gap:12px;">' +
          segs.map((s) => '<span class="row" style="gap:5px;"><span class="dot" style="background:' + s.color + ';"></span>' + s.lbl + ': <strong style="color:var(--foreground);">' + s.val + '</strong></span>').join("") +
          '<span class="row" style="gap:5px;">' + (LOCALE === "es" ? "Margen:" : "Headroom:") + ' <strong style="color:' + (res.breakdown.adminHeadroom < 0 ? "var(--error)" : "var(--success)") + ';">' + res.breakdown.adminHeadroom + '</strong></span>' +
        '</div>';
      }
      return '<div class="row-between"><span class="semibold sm">' + T.capPeak + '</span>' +
        '<span class="badge num ' + statusBadge + '">' + res.totalPeak + ' / ' + res.maxCapacity + ' ' + esc(CM.unit) + ' (' + res.utilizationPct + '%)</span></div>' +
        '<div class="bar-track" style="gap:2px;">' + segHtml + '</div>' +
        legendHtml +
        '<div class="xs">' + esc(res.verdict) + '</div>';
    }

    function poolSuffix(lbl) {
      return /\bpool\b/i.test(String(lbl || "")) ? String(lbl) : String(lbl || "") + " Pool";
    }

    function renderCapacitySimulatorCard() {
      const res = simulateCapacity(SPEC, state.cap);
      const tierBtns = CM.tiers.map((t) =>
        '<button class="btn btn-sm' + (state.cap.tier === t.id ? " active" : "") + '" data-action="cap-tier" data-val="' + esc(t.id) + '">' + esc(t.label) + ' (' + t.maxCapacity + ')</button>'
      ).join("");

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
          '<div><div class="bold">' + esc(CM.title) + '</div><div class="xs muted">' + esc(CM.subtitle) + '</div></div>' +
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
      return '<div class="col" style="gap:3px;">' +
        '<div class="row-between xs"><span class="muted">' + esc(label) + '</span><span class="mono bold" data-val-for="' + id + '" data-unit="' + esc(unit || "") + '">' + val + ' ' + esc(unit || "") + '</span></div>' +
        '<input type="range" id="' + id + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + val + '" />' +
      '</div>';
    }

    function renderCostResultInner(res) {
      const total = Math.max(1, res.totalMonthlyUsd);
      const maxLine = Math.max(1, ...res.lineItems.map((l) => l.monthlyUsd));
      const slaBadgeText = res.slaTier === "regional" ? CORE_I18N[LOCALE].slaRegional : res.slaTier === "zonal" ? CORE_I18N[LOCALE].slaZonal : CORE_I18N[LOCALE].slaNone;
      const slaBadgeCls = res.slaTier === "regional" ? "badge-ok" : res.slaTier === "zonal" ? "badge-primary" : "badge-warn";
      return '<div class="grid-3">' +
        '<div class="subcard"><div class="xs muted">' + T.costPerUnit(res.unitMetricLabel) + '</div><div class="bold num">$' + res.unitCostUsd + '</div></div>' +
        '<div class="subcard"><div class="xs muted">' + T.costBilling + '</div><div class="bold sm">' + esc(res.billingModeApi) + '</div></div>' +
        '<div class="subcard"><div class="xs muted">' + T.costSla + '</div><div><span class="badge ' + slaBadgeCls + '">' + esc(slaBadgeText) + '</span></div></div>' +
      '</div>' +
      '<div class="col" style="gap:8px;">' + res.lineItems.map((l) => {
        const pct = Math.round((l.monthlyUsd / total) * 100);
        const col = esc(l.color || "var(--chart-1)");
        return '<div class="col" style="gap:3px;">' +
          '<div class="row-between xs"><span>' + esc(l.component) + '</span><span class="mono num"><span class="muted" style="margin-right:8px;">' + pct + '%</span><strong style="color:var(--foreground);">$' + l.monthlyUsd + '</strong></span></div>' +
          '<div class="bar-track" style="height:6px;"><div class="bar-fill" style="width:' + Math.max(3, Math.round((l.monthlyUsd / maxLine) * 100)) + '%;background:linear-gradient(90deg,' + col + ',color-mix(in srgb,' + col + ' 68%,white));"></div></div>' +
        '</div>';
      }).join("") + '</div>';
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
          return '<div class="col" style="gap:3px;"><div class="row-between xs"><span class="muted">' + esc(d.label) + '</span><span class="mono bold" data-val-for="dim-' + esc(d.id) + '" data-unit="' + esc(d.unit || "") + '">' + val + ' ' + esc(d.unit || "") + '</span></div>' +
            '<input type="range" data-cost-dim="' + esc(d.id) + '" min="' + d.min + '" max="' + d.max + '" step="' + (d.step || 1) + '" value="' + val + '" /></div>';
        }).join("") + '</div>';
      } else {
        const L = COST_M.labels || {};
        controlsHtml = '<div class="grid-2" style="gap:10px;">' +
          '<div class="col" style="gap:8px;">' +
            sliderRow("cost-api-inst", (L.apiName || "API") + (es ? " Instancias" : " Instances"), state.cost.apiInstances, 1, 10, 1, "inst") +
            sliderRow("cost-worker-inst", (L.workerName || "Worker") + (es ? " Instancias" : " Instances"), state.cost.workerInstances, 0, 8, 1, "inst") +
            (Number(COST_M.activeBillingThresholdHours ?? COST_M.sseInstanceBillingThresholdHours ?? 0) > 0
              ? sliderRow("cost-hours", es ? "Horas Activas / Streaming" : "Active / Streaming Hours", state.cost.activeHours, 0, 730, 10, "h/mo")
              : '') +
          '</div>' +
          '<div class="col" style="gap:8px;">' +
            sliderRow("cost-storage", es ? "Almacenamiento BD" : "DB Storage", state.cost.storageGb, 10, 500, 10, "GB") +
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
          '<div id="cost-total-badge" class="badge badge-primary" style="font-size:15px;padding:4px 12px;">~$' + res.totalMonthlyUsd + ' ' + esc(res.currency) + '/mo</div>' +
        '</div>' +
        (scenarios.length
          ? '<div class="row" style="gap:6px;">' + scenarios.map((s) =>
              '<button class="btn btn-sm' + (s.tone === "critical" ? " btn-danger" : state.cost.scenario === s.id ? " active" : "") + '" data-action="cost-scenario" data-val="' + esc(s.id) + '">' + esc(s.label) + '</button>'
            ).join("") + '</div>'
          : '') +
        controlsHtml +
        '<div id="cost-result-box" class="col" style="gap:10px;">' + renderCostResultInner(res) + '</div>' +
      '</div>';
    }

    function renderCapacityTab() {
      const sc = SPEC.scaling || {};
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

      const stagesHtml = '<div class="grid-2">' +
        '<div class="card col"><div class="bold">' + T.stagesTitle + '</div>' +
          (sc.stages || []).map((st) => '<div class="subcard col" style="gap:4px;"><div class="row-between"><span class="badge badge-primary">' + esc(st.stage) + '</span><span class="xs muted">' + esc(st.target || "") + '</span></div>' + (st.name ? '<div class="semibold sm">' + esc(st.name) + '</div>' : '') + '<div class="xs muted">' + esc(st.changes || "") + '</div></div>').join("") +
        '</div>' +
        '<div class="card col"><div class="bold">' + T.testsTitle + '</div>' +
          (sc.capacityTests || []).map((ct) =>
            '<div class="subcard col" style="gap:4px;"><div class="row" style="gap:6px;"><span class="badge badge-warn">' + esc(ct.id) + '</span><span class="semibold sm">' + esc(ct.name) + '</span></div>' +
            (ct.tool ? '<div class="xs"><span class="muted">' + (LOCALE === "es" ? "Herramienta: " : "Tool: ") + '</span><span class="mono">' + esc(ct.tool) + '</span></div>' : '') +
            (ct.goal ? '<div class="xs muted">' + esc(ct.goal) + '</div>' : (ct.target ? '<div class="xs muted">' + esc(ct.target) + '</div>' : '')) +
            (ct.threshold ? '<div class="xs"><span class="badge badge-ok" style="white-space:normal;">' + esc(ct.threshold) + '</span></div>' : '') +
            '</div>'
          ).join("") +
        '</div>' +
      '</div>';

      return '<div class="grid-2">' + renderCapacitySimulatorCard() + renderCostEstimatorCard() + '</div>' + matrixHtml + stagesHtml;
    }

    function renderMultiCloudTab() {
      const mc = SPEC.multicloud || {};
      const s2z = mc.scaleToZeroVerdict || {};
      const sh = SPEC.selfHosted || {};

      const mcCard = '<div class="card col">' +
        '<div class="bold">' + T.scaleToZeroTitle + '</div>' +
        '<div class="banner banner-ok sm">' + esc(s2z.headline || "") + '</div>' +
        '<div class="grid-2">' +
          '<div class="subcard col"><div class="semibold sm" style="color:var(--success);">' + T.canZero + '</div><ul class="xs" style="margin:0 0 0 18px;">' + (s2z.canScaleToZero || []).map((x) => '<li>' + esc(x) + '</li>').join("") + '</ul></div>' +
          '<div class="subcard col"><div class="semibold sm" style="color:var(--warning);">' + T.cannotZero + '</div><ul class="xs" style="margin:0 0 0 18px;">' + (s2z.cannotScaleToZero || []).map((x) => '<li>' + esc(x) + '</li>').join("") + '</ul></div>' +
        '</div>' +
        '<div class="table-wrap"><table><thead><tr>' + CORE_I18N[LOCALE].multicloudCols.map((c) => '<th>' + esc(c) + '</th>').join("") + '</tr></thead><tbody>' +
          (mc.providers || []).map((p) => '<tr><td class="semibold">' + esc(p.name) + '</td><td>' + esc(p.compute) + '</td><td>' + esc(p.scaleToZero) + '</td><td>' + esc(p.database || p.datastore || p.postgres || "—") + '</td><td>' + esc(p.queue || p.messaging || "—") + '</td><td class="mono bold">' + esc(p.monthlyEst) + '</td></tr>').join("") +
        '</tbody></table></div>' +
      '</div>';

      const shCard = sh.notApplicable
        ? '<div class="card col"><div class="row-between"><span class="bold">' + T.selfHostedTitle + '</span><span class="badge badge-low">' + T.notApplicableLabel + '</span></div><div class="sm muted">' + esc(sh.notApplicable) + '</div></div>'
        : '<div class="card col">' +
            '<div><div class="bold">' + esc(sh.headline || T.selfHostedTitle) + '</div><div class="xs muted">' + esc(sh.summary || "") + '</div></div>' +
            '<div class="semibold sm">' + T.ingressTitle + '</div>' +
            '<div class="grid-3">' + (sh.ingressOptions || []).map((o) =>
              '<div class="subcard col" style="gap:5px;"><div class="row-between"><span class="bold sm">' + esc(o.name) + '</span><span class="badge badge-' + esc(o.status || "ok") + '">' + esc(o.portsOpen || "") + '</span></div>' +
              '<div class="xs">' + esc(o.pros) + '</div><div class="xs muted">' + esc(o.caveats) + '</div></div>'
            ).join("") + '</div>' +
            ((sh.addOnServices || []).length ? '<div class="semibold sm">' + T.addonsTitle + '</div><div class="grid-3">' + sh.addOnServices.map((a) =>
              '<div class="subcard col" style="gap:4px;"><span class="badge badge-primary">' + esc(a.category) + '</span><div class="bold sm">' + esc(a.tool) + '</div><div class="xs muted">' + esc(a.why) + '</div><div class="xs mono">' + esc(a.exposure) + '</div></div>'
            ).join("") + '</div>' : '') +
            '<div class="grid-2">' +
              '<div class="subcard col"><div class="semibold sm">' + T.bareMetalTitle + '</div><ul class="xs" style="margin:0 0 0 18px;">' + (sh.bareMetalChecklist || []).map((x) => '<li>' + esc(x) + '</li>').join("") + '</ul></div>' +
              '<div class="subcard col"><div class="semibold sm">' + T.graduationTitle + '</div>' + (sh.graduationTriggers || []).map((g) => '<div class="xs" style="margin-bottom:6px;"><strong>' + esc(g.phase) + '</strong> <span class="muted">(' + esc(g.when) + ')</span><br/>' + esc(g.action) + '</div>').join("") + '</div>' +
            '</div>' +
          '</div>';

      return mcCard + shCard;
    }

    function renderIamTab() {
      const iam = SPEC.iamAndNetwork || {};
      const ilb = iam.ilbVerdict || {};
      const findingRepos = [...new Set((SPEC.findings || []).map((f) => f.repo).filter(Boolean))];
      const repos = findingRepos.length ? findingRepos : [...new Set((SPEC.project?.repos || []).map((r) => r.name).filter(Boolean))];

      const filteredFindings = (SPEC.findings || []).filter((f) => {
        if (state.sevFilter !== "all" && f.sev !== state.sevFilter) return false;
        if (state.repoFilter !== "all" && String(f.repo || "").toLowerCase() !== state.repoFilter.toLowerCase()) return false;
        if (state.searchQuery) {
          const hay = (f.id + " " + f.title + " " + f.file + " " + f.category + " " + f.impact + " " + f.fix).toLowerCase();
          if (!hay.includes(state.searchQuery.toLowerCase())) return false;
        }
        return true;
      });

      return '<div class="grid-2">' +
        '<div class="card col">' +
          '<div class="row-between"><span class="bold">' + T.ilbTitle + '</span><span class="badge ' + (ilb.neededNow ? "badge-warn" : "badge-ok") + '">' + (ilb.neededNow ? T.ilbNeeded : T.ilbNotNeeded) + '</span></div>' +
          '<div class="sm">' + esc(ilb.summary || "") + '</div>' +
          '<ul class="xs muted" style="margin:0 0 0 18px;">' + (ilb.reasons || []).map((r) => '<li>' + esc(r) + '</li>').join("") + '</ul>' +
        '</div>' +
        '<div class="card col"><div class="bold">' + T.sepTitle + '</div><ul class="xs" style="margin:0 0 0 18px;">' + (iam.separationPrinciples || []).map((p) => '<li>' + esc(p) + '</li>').join("") + '</ul></div>' +
      '</div>' +
      '<div class="card col"><div class="bold">' + T.saTitle + '</div><div class="table-wrap"><table><thead><tr>' +
        CORE_I18N[LOCALE].iamCols.map((c) => '<th>' + esc(c) + '</th>').join("") +
      '</tr></thead><tbody>' +
        (iam.serviceAccounts || []).map((sa) => '<tr><td class="mono semibold">' + esc(sa.name) + '</td><td>' + esc(sa.workload) + '</td><td class="xs">' + esc((sa.roles || []).join("; ")) + '</td><td class="xs">' + esc((sa.secrets || []).join(", ")) + '</td><td class="xs muted">' + esc(sa.mustNotHave) + '</td></tr>').join("") +
      '</tbody></table></div></div>' +
      '<div class="card col">' +
        '<div class="row-between">' +
          '<span class="bold">' + T.findingsTitle + ' (' + filteredFindings.length + ')</span>' +
          '<div class="row" style="gap:6px;">' +
            '<select class="select" id="sev-filter"><option value="all">' + T.allSev + '</option><option value="critical"' + (state.sevFilter === "critical" ? " selected" : "") + '>' + (LOCALE === "es" ? "Crítico" : "Critical") + '</option><option value="high"' + (state.sevFilter === "high" ? " selected" : "") + '>' + (LOCALE === "es" ? "Alto" : "High") + '</option><option value="medium"' + (state.sevFilter === "medium" ? " selected" : "") + '>' + (LOCALE === "es" ? "Medio" : "Medium") + '</option><option value="low"' + (state.sevFilter === "low" ? " selected" : "") + '>' + (LOCALE === "es" ? "Bajo" : "Low") + '</option></select>' +
            '<select class="select" id="repo-filter"><option value="all">' + T.allRepos + '</option>' + repos.map((r) => '<option value="' + esc(r) + '"' + (state.repoFilter === r ? " selected" : "") + '>' + esc(r) + '</option>').join("") + '</select>' +
            '<input class="input" id="finding-search" type="search" placeholder="' + esc(T.searchPlaceholder) + '" value="' + esc(state.searchQuery) + '" />' +
            '<button class="btn btn-sm btn-primary" data-action="export-jira">' + T.exportJira + '</button>' +
            '<button class="btn btn-sm" data-action="export-linear">' + T.exportLinear + '</button>' +
            '<button class="btn btn-sm" data-action="copy-tickets-md">' + T.copyTicketsMd + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="table-wrap"><table><thead><tr>' + CORE_I18N[LOCALE].findingsCols.map((c) => '<th>' + esc(c) + '</th>').join("") + '</tr></thead><tbody>' +
          filteredFindings.map((f) => '<tr><td class="mono semibold">' + esc(f.id) + '</td><td><span class="badge badge-' + esc(f.sev) + '">' + esc(f.sev) + '</span></td><td class="mono xs">' + esc(f.repo) + '</td><td class="xs">' + esc(f.category) + '</td><td class="semibold">' + esc(f.title) + '</td><td class="mono xs muted">' + esc(f.file) + '</td><td class="xs">' + esc(f.fix) + '</td></tr>').join("") +
        '</tbody></table></div>' +
      '</div>' +
      '<div class="card col"><div class="bold">' + T.checklistTitle + '</div><div class="grid-2">' +
        (SPEC.checklist || []).map((item) => {
          const prio = classifyChecklistPriority(item);
          const done = Boolean(state.checklistState[item.id]);
          return '<label class="subcard row" style="align-items:flex-start;cursor:pointer;">' +
            '<input type="checkbox" data-check="' + esc(item.id) + '"' + (done ? " checked" : "") + '/>' +
            '<div class="col" style="gap:3px;flex:1;"><div class="row-between"><span class="mono xs muted">' + esc(item.id) + '</span><span class="badge badge-' + prio + '">' + esc(item.tag || prio) + '</span></div>' +
            '<span class="xs" style="' + (done ? "text-decoration:line-through;opacity:0.6;" : "") + '">' + esc(item.label) + '</span></div></label>';
        }).join("") +
      '</div></div>';
    }

    function renderComplianceTab() {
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
      const fullMd = exportMarkdown(SPEC);
      const specId = SPEC.project?.id || "project";
      const envCount = ENV_KEYS.length;
      const resourceCount = 11 + envCount;
      const cliCheatsheet = [
        "# UNIX CLI (grep / jq / Select-String friendly)",
        "node infra-lens/bin/infra-lens.mjs findings --spec infra-spec.json --sev critical",
        "node infra-lens/bin/infra-lens.mjs capacity --spec infra-spec.json --maxInstances 2 --apiPool 5",
        "node infra-lens/bin/infra-lens.mjs cost --spec infra-spec.json --scenario " + ((COST_M.scenarios && COST_M.scenarios[0]?.id) || "prod"),
        "node infra-lens/bin/infra-lens.mjs diff --spec infra-spec.json --from " + ENV_KEYS[0] + " --to " + ENV_KEYS[ENV_KEYS.length - 1],
        "node infra-lens/bin/infra-lens.mjs tickets --spec infra-spec.json --format jira-csv --out tickets.csv",
        "",
        "# Local stdio MCP Server (13 tools, " + resourceCount + " resources, 2 prompts)",
        "node infra-lens/bin/infra-lens.mjs mcp --spec infra-spec.json",
        "",
        "# Mount as UNIX VFS via openai/mcpfs (Linux/macOS FUSE)",
        "mcpfs-fusefs /mnt/infra --uri 'stdio://node?args=infra-lens/bin/infra-lens.mjs,mcp,--spec,infra-spec.json'",
        "",
        "# Cross-platform fallback (Windows / macOS / Linux — no FUSE needed)",
        "node infra-lens/bin/infra-lens.mjs materialize --spec infra-spec.json --out .mcpfs",
      ].join("\n");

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
      document.querySelectorAll("[data-tab]").forEach((el) => {
        el.addEventListener("click", () => { state.tab = el.dataset.tab; render(); });
      });

      document.querySelectorAll(".node-group").forEach((el) => {
        el.addEventListener("click", () => {
          state.selectedNode = el.dataset.node;
          render();
        });
        el.addEventListener("mouseenter", () => {
          const svg = el.closest("svg");
          if (!svg) return;
          const nid = el.dataset.node;
          const hotNodes = new Set([nid]);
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
        el.addEventListener("mouseleave", () => {
          const svg = el.closest("svg");
          if (!svg) return;
          svg.classList.remove("has-hover");
          svg.querySelectorAll(".is-hot").forEach((x) => x.classList.remove("is-hot"));
        });
      });

      document.querySelectorAll("[data-action]").forEach((el) => {
        el.addEventListener("click", () => {
          const act = el.dataset.action;
          const val = el.dataset.val;
          if (act === "set-env") {
            state.env = val;
            state.selectedNode = SPEC.environments[val]?.nodes?.[0]?.id || null;
            render();
          } else if (act === "set-compare") {
            state.compareMode = val === "true";
            render();
          } else if (act === "set-clayout") {
            state.compareLayout = val;
            render();
          } else if (act === "set-flip") {
            state.compareFlipSide = val;
            render();
          } else if (act === "set-flow") {
            state.flow = val;
            render();
          } else if (act === "toggle-labels") {
            state.labelMode = state.labelMode === "all" ? "compact" : "all";
            render();
          } else if (act === "zoom") {
            if (val === "in") state.zoom = Math.min(2.2, Number((state.zoom + 0.15).toFixed(2)));
            else if (val === "out") state.zoom = Math.max(0.6, Number((state.zoom - 0.15).toFixed(2)));
            else state.zoom = 1;
            render();
          } else if (act === "export-env") {
            const payload = exportSingleEnvironment(SPEC, state.env);
            downloadFile((SPEC.project?.id || "infra") + "-env-" + state.env + ".json", JSON.stringify(payload, null, 2), "application/json");
          } else if (act === "export-diff") {
            const payload = diffEnvironments(SPEC, state.compareA, state.compareB);
            downloadFile((SPEC.project?.id || "infra") + "-diff-" + state.compareA + "-to-" + state.compareB + ".json", JSON.stringify(payload, null, 2), "application/json");
          } else if (act === "copy-adr-prompt") {
            const diff = diffEnvironments(SPEC, state.compareA, state.compareB);
            const fence = String.fromCharCode(96).repeat(3);
            const prompt = diff.suggestedAgentPrompt + "\n\n" + fence + "json\n" + JSON.stringify(diff, null, 2) + "\n" + fence;
            copyText(prompt, T.copied);
          } else if (act === "cap-tier") {
            state.cap.tier = val;
            state.cost.tier = val;
            render();
          } else if (act === "cap-preset") {
            const src = val === "recommended" ? CM.recommended : CM.current;
            state.cap = { ...state.cap, ...src };
            if (src.tier) state.cost.tier = src.tier;
            render();
          } else if (act === "cost-scenario") {
            const sc = (COST_M.scenarios || []).find((s) => s.id === val);
            if (sc) {
              state.cost.scenario = sc.id;
              if (sc.tier) { state.cost.tier = sc.tier; state.cap.tier = sc.tier; }
              if (IS_FORMULA_COST) {
                for (const d of COST_M.dimensions || []) {
                  if (sc[d.id] !== undefined) state.cost[d.id] = sc[d.id];
                }
              } else {
                if (sc.inst !== undefined || sc.apiInstances !== undefined) {
                  const v = Number(sc.apiInstances ?? sc.inst);
                  state.cost.apiInstances = v; state.cap.maxInstances = v;
                }
                if (sc.api !== undefined) state.cap.apiPool = Number(sc.api);
                if (sc.worker !== undefined) state.cap.workerPool = Number(sc.worker);
                if (sc.job !== undefined) state.cap.jobPool = Number(sc.job);
                if (sc.wSel && String(sc.wSel).includes(":")) {
                  const [wi, wc] = String(sc.wSel).split(":").map(Number);
                  state.cost.workerInstances = wi; state.cost.workerVcpu = wc; state.cap.workerInstances = wi;
                }
                if (sc.workerInstances !== undefined) { state.cost.workerInstances = Number(sc.workerInstances); state.cap.workerInstances = Number(sc.workerInstances); }
                if (sc.apiCpu !== undefined) state.cost.apiCpu = Number(sc.apiCpu);
                if (sc.activeHours !== undefined || sc.sse !== undefined) state.cost.activeHours = Number(sc.activeHours ?? sc.sse);
                if (sc.storageGb !== undefined || sc.ssd !== undefined) state.cost.storageGb = Number(sc.storageGb ?? sc.ssd);
                if (sc.unitCount !== undefined || sc.orgs !== undefined) state.cost.unitCount = Number(sc.unitCount ?? sc.orgs);
                if (sc.queueMode !== undefined || sc.valkey !== undefined) state.cost.queueMode = String(sc.queueMode ?? sc.valkey);
                if (sc.stagingMode !== undefined || sc.stg !== undefined) state.cost.stagingMode = String(sc.stagingMode ?? sc.stg);
                if (sc.cdnFrontend !== undefined || sc.gcs !== undefined) state.cost.cdnFrontend = Boolean(sc.cdnFrontend ?? sc.gcs);
                if (sc.wafEnabled !== undefined || sc.armor !== undefined) state.cost.wafEnabled = Boolean(sc.wafEnabled ?? sc.armor);
                if (sc.observabilityEnabled !== undefined || sc.obs !== undefined) state.cost.observabilityEnabled = Boolean(sc.observabilityEnabled ?? sc.obs);
              }
              render();
            }
          } else if (act === "export-jira") {
            const csv = generateTickets(SPEC, { sev: state.sevFilter === "all" ? undefined : state.sevFilter, repo: state.repoFilter === "all" ? undefined : state.repoFilter, format: "jira-csv" });
            downloadFile((SPEC.project?.id || "infra") + "-jira-tickets.csv", csv, "text/csv");
          } else if (act === "export-linear") {
            const csv = generateTickets(SPEC, { sev: state.sevFilter === "all" ? undefined : state.sevFilter, repo: state.repoFilter === "all" ? undefined : state.repoFilter, format: "linear-csv" });
            downloadFile((SPEC.project?.id || "infra") + "-linear-tickets.csv", csv, "text/csv");
          } else if (act === "copy-tickets-md") {
            const md = generateTickets(SPEC, { sev: state.sevFilter === "all" ? undefined : state.sevFilter, repo: state.repoFilter === "all" ? undefined : state.repoFilter, format: "md" });
            copyText(md, T.copied);
          } else if (act === "copy-md") {
            copyText(exportMarkdown(SPEC), T.copied);
          } else if (act === "toggle-theme") {
            currentTheme = currentTheme === "dark" ? "light" : "dark";
            applyTheme(currentTheme);
            render();
          } else if (act === "import-spec") {
            const inp = document.getElementById("spec-file-input");
            if (inp) inp.click();
          } else if (act === "export-spec") {
            downloadFile((SPEC.project?.id || "infra") + "-spec.json", JSON.stringify(SPEC, null, 2), "application/json");
          } else if (act === "download-md") {
            downloadFile((SPEC.project?.id || "infra") + "-infra-analysis.md", exportMarkdown(SPEC), "text/markdown");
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
              if (!parsed.environments || !parsed.project) throw new Error("Missing project or environments");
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
      bindSelect("sel-comp-a", (v) => { state.compareA = v; render(); });
      bindSelect("sel-comp-b", (v) => { state.compareB = v; render(); });
      bindSelect("sev-filter", (v) => { state.sevFilter = v; render(); });
      bindSelect("repo-filter", (v) => { state.repoFilter = v; render(); });
      const searchEl = document.getElementById("finding-search");
      if (searchEl) searchEl.addEventListener("input", (e) => {
        state.searchQuery = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const next = document.getElementById("finding-search");
        if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch {} }
      });

      document.querySelectorAll("[data-check]").forEach((el) => {
        el.addEventListener("change", () => {
          state.checklistState[el.dataset.check] = el.checked;
          saveChecklistState();
          render();
        });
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
        if (badge) badge.textContent = "~$" + res.totalMonthlyUsd + " " + res.currency + "/mo";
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
      bindCapRange("cap-inst", (v) => { state.cap.maxInstances = v; });
      bindCapRange("cap-winst", (v) => { state.cap.workerInstances = v; });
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
          state.cost.scenario = null;
          updateValLabel(id, v);
          updateCostLive();
        });
      };
      bindCostRange("cost-api-inst", (v) => { state.cost.apiInstances = v; });
      bindCostRange("cost-worker-inst", (v) => { state.cost.workerInstances = v; });
      bindCostRange("cost-hours", (v) => { state.cost.activeHours = v; });
      bindCostRange("cost-storage", (v) => { state.cost.storageGb = v; });
      bindCostRange("cost-units", (v) => { state.cost.unitCount = v; });
      const bindToggle = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener("change", (e) => { fn(e.target.checked); state.cost.scenario = null; updateCostLive(); }); };
      bindToggle("cost-waf", (v) => { state.cost.wafEnabled = v; });
      bindToggle("cost-cdn", (v) => { state.cost.cdnFrontend = v; });
      bindToggle("cost-obs", (v) => { state.cost.observabilityEnabled = v; });
      bindSelect("cost-queue", (v) => { state.cost.queueMode = v; state.cost.scenario = null; updateCostLive(); });
      bindSelect("cost-stg", (v) => { state.cost.stagingMode = v; state.cost.scenario = null; updateCostLive(); });

      // Formula Cost dimensions
      document.querySelectorAll("[data-cost-dim]").forEach((el) => {
        const dimId = el.dataset.costDim;
        const ev = el.type === "range" ? "input" : "change";
        el.addEventListener(ev, () => {
          const v = el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value;
          state.cost[dimId] = v;
          state.cost.scenario = null;
          if (el.type === "range") updateValLabel("dim-" + dimId, v);
          updateCostLive();
        });
      });
    }

    render();
  })();
  </script>
</body>
</html>`;
}
