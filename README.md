<div align="center">
  <img src="assets/logo.svg" alt="infra-lens logo" width="88" height="88" />
  <h1>infra-lens</h1>
  <p><strong>Turn any codebase into an offline interactive Infra Studio, capacity/cost simulator, UNIX CLI, and MCP / <code>openai/mcpfs</code> server — from one portable JSON spec.</strong></p>

  <p>
    <a href="#-30-second-quickstart">Quickstart</a> •
    <a href="#-how-it-works">Architecture</a> •
    <a href="#%EF%B8%8F-how-it-compares">Comparison</a> •
    <a href="#-cli-mcp--openaimcpfs">CLI &amp; MCP</a> •
    <a href="#-ai-agent-skills">Agent Skills</a>
  </p>

  <p>
    <a href="https://github.com/th3nolo/infra-lens/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/th3nolo/infra-lens/ci.yml?branch=main&style=flat-square&logo=github&label=CI" alt="CI Status" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node >=20" />
    <img src="https://img.shields.io/badge/dependencies-0-06b6d4?style=flat-square" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/MCP_%2B_mcpfs-JSON--RPC_2.0-8b5cf6?style=flat-square" alt="MCP + mcpfs" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3b82f6?style=flat-square" alt="MIT License" /></a>
  </p>
</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/studio-topology.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/studio-light.png" />
    <img src="assets/studio-topology.png" alt="infra-lens Offline Visual Infra Studio — Topology & Inspector" width="100%" />
  </picture>
</p>

---

## Why `infra-lens`?

Most infrastructure docs rot in stale diagrams, spreadsheets, and scattered ADRs. `infra-lens` uses a **Single-Core, Zero-Dependency** architecture (`src/core.mjs`) so your visual topology, mathematical capacity/cost simulators, Markdown reports, UNIX CLI (`grep`/`jq`), and AI coding agents (via **MCP** & **`openai/mcpfs`**) all read the **exact same truth** — with zero cloud lock-in and zero external CDN dependencies.

### Key Capabilities

- **100% Offline Standalone Visual Studio (`.html`)** — Zero external CDN scripts, built-in **Dark / Light mode**, English & Spanish i18n, monochrome-first cards with crisp selection rings, rounded orthogonal SVG edges with **interactive hover-focus path highlighting**, **Zoom / Drag-to-Pan**, keyboard shortcuts (`1–6`, `T`, `+/-`, `Esc`, `/`), and hot **Import / Export JSON**.
- **IcePanel-Style C4 Drill-Down & Numbered Flow Playback** — Double-click any service with a `⊞ N` badge (or click **Open Internals** in the Inspector) to drill from L2 Containers into **C4 Level 3/4 Service Internals** with breadcrumb trails (`Esc` to step back), dashed **External Boundary** context nodes (`EXT`), and **step-by-step numbered flow playback** (`◀` / `▶`) that seamlessly flies across L2 and L3 views.
- **Recursive Environment Compare A ⇄ B & Agent-Ready ADR Export** — Compare any two topologies (`Current VPS → Recommended Cloud`, `Staging → Prod`) via **Flip A ⇄ B**, **Stacked**, or **Side-by-Side** mode, drill recursively into **L3 Internal Diffs** (`⊞ ΔN` / **Compare Internals →**), export structured ADR Diff JSON, and generate component-linked **Jira / Linear CSV** tickets.
- **Polymorphic Capacity & Cost Simulators** — Supports `connection-pool` (SQL rolling-deploy math with multi-segment stacked capacity breakdown), `serverless-concurrency` (Lambda/DynamoDB/SQS), `k8s-replicas` (pods/vCPU/maxSurge), and declarative `formula` FinOps cost models with `%` share bars — mathematically identical across Studio UI, CLI, and MCP.
- **Polyglot Repo Auto-Scanner & Strict Geometry Validator** — Scans Node/TS, Python, Go, .NET, Java/Kotlin, Rust, Terraform, AWS CDK, SAM/CloudFormation, Bicep, Pulumi, Helm/K8s, Docker, and CI pipelines (auto-generating L3 service internals from source folders); validates all L2/L3 views recursively with **Liang-Barsky segment-vs-node intersection detection** and **DFS cycle checks**.
- **Build Like MCP, Consume Like UNIX** — Run as a local stdio JSON-RPC 2.0 MCP server (**15 tools**, **`12 + N + V` virtual resources**, 2 dynamic prompts), mount as a filesystem with [`openai/mcpfs`](https://github.com/openai/mcpfs), or materialize portable `.sh`/`.ps1` wrappers on Windows/macOS/Linux.

---

## Visual Tour

<table>
  <tr>
    <td width="50%">
      <strong>C4 Level 3 Service Internals &amp; Numbered Flow Playback</strong><br />
      <sub>Drill into service internals with breadcrumbs, dashed external boundary nodes (<code>EXT</code>), and cross-level step-by-step flow walkthroughs.</sub>
      <br /><br />
      <img src="assets/studio-drilldown.png" alt="C4 Level 3 Service Internals and Numbered Flow Playback" width="100%" />
    </td>
    <td width="50%">
      <strong>Compare A ⇄ B &amp; Recursive Architectural Diff</strong><br />
      <sub>Visual node/edge deltas (<code>+NEW</code> / <code>−DEL</code> / <code>ΔMOD</code>), recursive L3 internal diffs, and one-click ADR Diff JSON &amp; Agent Prompt export.</sub>
      <br /><br />
      <img src="assets/studio-compare.png" alt="Compare Mode and Architectural Diff" width="100%" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>Live Capacity &amp; Monthly Cost Simulators</strong><br />
      <sub>Catch rolling-deploy DB pool overflows, serverless concurrency ceilings, and per-tenant unit economics before production.</sub>
      <br /><br />
      <img src="assets/studio-capacity.png" alt="Capacity Pool and Monthly Cost Simulator" width="100%" />
    </td>
  </tr>
</table>

<details>
  <summary><strong>Preview Light Mode Studio</strong> (auto-switches with your GitHub theme in the hero above, or press <code>T</code> in the Studio)</summary>
  <br />
  <img src="assets/studio-light.png" alt="infra-lens Offline Visual Infra Studio — Light Mode" width="100%" />
</details>

---

## 🏗 How It Works

```mermaid
flowchart LR
    Repo["Any Local Repository\n(Node / Py / Go / .NET / Java / Rust\nTerraform / CDK / Bicep / Helm / Docker)"]
    Scan["infra-lens scan\n+ AI Audit Skills"]
    Spec[("infra-spec.json\n(Portable v2.1 Contract)")]
    Core["src/core.mjs\n(Single Source of Truth · 0 deps)"]

    Studio["1. Offline Visual Studio (.html)\n6 Tabs · C4 L2→L3 · Flows · Compare A⇄B"]
    Md["2. Executive Report (.md)\nTables · Internals · Flows · IAM · GDPR"]
    Cli["3. UNIX CLI (--ndjson / --tsv)\ninternals · flow · diff · Jira/Linear CSV"]
    Mcp["4. Stdio MCP Server\n15 Tools · 12+N+V Resources · openai/mcpfs"]

    Repo --> Scan --> Spec --> Core
    Core --> Studio
    Core --> Md
    Core --> Cli
    Core --> Mcp
```

---

## ⚖️ How It Compares

`infra-lens` is not a general-purpose drawing whiteboard or a live cloud-billing scraper — it is an **offline-first architecture, capacity/cost, and SRE audit engine** driven by one repo-grounded JSON contract.

| Capability | **`infra-lens`** | **LikeC4 / Structurizr** | **IcePanel / Ilograph** | **Cloudcraft / Brainboard** | **Eraser.io / D2 / Mermaid** | **Infracost** |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Primary Focus** | Repo-grounded SRE audit, topology diff, capacity + FinOps studio | Architecture-as-Code & multi-level C4 models | Interactive C4 SaaS / perspective drill-downs | Live cloud account visualization / visual Terraform | Text-to-diagram & collaborative engineering docs | Exact Terraform FinOps cost diffs in CI/PRs |
| **100% Offline Single-File HTML, Zero Deps** | ✅ **Yes (`0` npm deps)** | ⚠️ Local CLI/SPA build (Node toolchain) | ❌ SaaS (Ilograph has paid Desktop app) | ❌ Cloud SaaS | ⚠️ D2/Mermaid CLI yes; Eraser is SaaS | ⚠️ CLI binary + pricing API |
| **Drill-Down C4 L2→L3 + Numbered Flows** | ✅ **Breadcrumbs, `EXT` boundary, step playback** | ✅ Multi-level C4 views + dynamic views | ✅ Interactive C4 drill-down + flows | ❌ Single-level cloud canvas | ❌ Static diagrams | ❌ No |
| **Environment Compare A ⇄ B + ADR Diff** | ✅ **Recursive L2+L3 Visual + JSON/Prompt** | ⚠️ Git text diff | ⚠️ Branch/version views | ⚠️ Brainboard Git/TF diff | ❌ Static / manual | 💰 Cost diff only |
| **Rolling-Deploy Capacity + Cost Simulators** | ✅ **SQL / FaaS / K8s + FinOps** | ❌ No | ❌ No | 💰 Cloudcraft live AWS/Azure cost; no pool math | ❌ No | 💰 Deep vendor SKU pricing; no capacity math |
| **Code-Evidenced SRE Audit (`file:line` → Tickets)** | ✅ **IAM, ILB, GDPR, Jira/Linear CSV** | ❌ No | ❌ No | ❌ No | ❌ No | ❌ No |
| **Layout & Geometry Approach** | Deterministic orthogonal SVG + recursive Liang-Barsky validator | Automatic Graphviz / WASM C4 auto-layout | Drag-and-drop canvas / auto-perspective layout | Isometric 3D/2D manual & imported canvas | Auto-layout (D2/Mermaid) or hybrid canvas | N/A (CLI / PR table) |
| **UNIX CLI + Local MCP / `openai/mcpfs`** | ✅ **15 MCP tools + `mcpfs` + NDJSON/TSV** | ✅ LikeC4 includes MCP server + CLI | ❌ SaaS integrations | ❌ SaaS APIs | ❌ No native `mcpfs` | ✅ CLI + CI integrations |
| **License / Hosting** | **MIT · 100% Local** | MIT (LikeC4) / Open-Core (Structurizr) | Commercial SaaS (Free tiers) | Commercial SaaS | OSS (D2/Mermaid) / Commercial (Eraser) | Apache 2.0 CLI + Cloud |

> **When to pair `infra-lens` with other tools:** Use **LikeC4** or **Ilograph** when authoring sprawling multi-team L1–L4 C4 catalogs with auto-layout; use **Infracost** in CI when pricing 500+ exact Terraform SKUs; use **`infra-lens`** when you want one zero-dependency spec that turns a codebase audit into an offline interactive topology & environment diff studio, rolling-deploy capacity simulator, executive Markdown report, Jira/Linear backlog, and `openai/mcpfs`-mountable AI context.

---

## ⚡ 30-Second Quickstart

Requires **Node.js >= 20** (no `npm install` needed — **zero dependencies**):

```bash
git clone https://github.com/th3nolo/infra-lens.git
cd infra-lens

# 1. Validate the included synthetic example strictly (0 errors, 0 warnings)
node .agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs infra-lens/examples/acme-saas.json --strict

# 2. Build the 100% offline standalone visual Studio HTML and open it in any browser
node infra-lens/bin/infra-lens.mjs build-ui --spec infra-lens/examples/acme-saas.json --out infra-lens/dist/acme-saas-studio.html

# 3. Export the structured Markdown report
node infra-lens/bin/infra-lens.mjs export-md --spec infra-lens/examples/acme-saas.json --out infra-lens/dist/acme-saas-infra.md

# 4. Auto-scan ANY of your own repositories into a valid starter spec
node infra-lens/bin/infra-lens.mjs scan /path/to/your-repo --name "MyProject" --org "MyOrg" --out infra-lens/specs/my-project.json
```

> **Privacy by Default:** `infra-lens/specs/`, `infra-lens/dist/`, and `infra-lens/.mcpfs/` are gitignored so private architecture specs and vulnerability audits are never accidentally committed.

---

## 🔌 CLI, MCP & `openai/mcpfs`

### UNIX Console Pipelines (`--ndjson` / `--tsv` / `--json`)

```bash
# Pipe critical findings into jq or grep
node infra-lens/bin/infra-lens.mjs findings --spec infra-lens/examples/acme-saas.json --sev critical --ndjson | jq -r '"\(.id)\t\(.file)\t\(.title)"'

# Run capacity & cost simulators with exact camelCase MCP keys or --stdin JSON
node infra-lens/bin/infra-lens.mjs capacity --spec infra-lens/examples/acme-saas.json --maxInstances 2 --apiPool 5 --tier standard
node infra-lens/bin/infra-lens.mjs cost --spec infra-lens/examples/acme-saas.json --scenario pilot

# Inspect C4 Level 3 service internals & numbered cross-level flow walkthroughs
node infra-lens/bin/infra-lens.mjs internals --spec infra-lens/examples/acme-saas.json --env recommended --node api
node infra-lens/bin/infra-lens.mjs flow --spec infra-lens/examples/acme-saas.json --flow web --tsv

# Export an agent-ready ADR diff (top-level environments OR L3 internal views) & Jira/Linear CSV tickets
node infra-lens/bin/infra-lens.mjs diff --spec infra-lens/examples/acme-saas.json --fromEnv staging --toEnv recommended --out diff.json
node infra-lens/bin/infra-lens.mjs diff --spec infra-lens/examples/acme-saas.json --fromView staging-api --toView recommended-api
node infra-lens/bin/infra-lens.mjs tickets --spec infra-lens/examples/acme-saas.json --format jira-csv --out tickets.csv
```

### Local Stdio MCP Server & `openai/mcpfs`

Mount live MCP resources (`summary.md`, `findings.ndjson`, `tickets-jira.csv`, `topology-<env>.json`, etc.) as a local UNIX filesystem via [`openai/mcpfs`](https://github.com/openai/mcpfs):

```bash
mcpfs-fusefs /mnt/infra-lens \
  --uri 'stdio://node?args=/abs/path/to/infra-lens/bin/infra-lens.mjs,mcp,--spec,/abs/path/to/infra-spec.json'

grep -rn "KMS\|GDPR" /mnt/infra-lens/resources/
```

Or materialize the exact same portable `resources/` + `tools/*.sh` / `tools/*.ps1` layout on Windows/macOS/Linux without FUSE:

```bash
node infra-lens/bin/infra-lens.mjs materialize --spec infra-lens/examples/acme-saas.json --out infra-lens/.mcpfs
```

---

## 🤖 AI Agent Skills

This repository includes two model-agnostic, project-agnostic Agent Skills under [`.agents/skills/`](.agents/skills):

| Skill | Purpose |
| :--- | :--- |
| **[`infra-lens-onboarding`](.agents/skills/infra-lens-onboarding/SKILL.md)** | End-to-end orchestration workflow, `v2.1` JSON schema reference (C4 L3 `views` & `flowSteps`), CLI/MCP/`mcpfs` guide, and recursive strict geometric validator (`validate-spec.mjs`). |
| **[`infra-audit-blueprint`](.agents/skills/infra-audit-blueprint/SKILL.md)** | Deep-dive 6-pillar SRE audit runbook parameterized by archetype (Self-Hosted→Cloud, Serverless FaaS, Managed Containers/SQL, Kubernetes Microservices, No-PII Internal). |

Copy `.agents/skills/` into any workspace using Antigravity, Claude Code, Codex, or Cursor to run consistent, code-evidenced infrastructure audits on any project.

---

## 📂 Repository Layout

```text
.
├── .agents/skills/
│   ├── infra-lens-onboarding/       # Onboarding skill, v2.1 schema, CLI/mcpfs guide & strict validator
│   └── infra-audit-blueprint/       # 6-pillar deep-dive audit blueprint (references 01–06)
├── .github/workflows/ci.yml         # Automated strict spec, CLI, MCP & scanner verification
├── assets/                          # Vector logo + high-res Studio UI screenshots
└── infra-lens/                      # Zero-dependency Node.js (>=20) toolkit
    ├── bin/infra-lens.mjs           # UNIX CLI + stdio MCP entrypoint
    ├── src/core.mjs                 # Pure browser + Node engine (Single Source of Truth)
    ├── src/engine.mjs               # Node loader + dynamic MCP TOOL_DEFINITIONS
    ├── src/mcp-server.mjs           # Local stdio JSON-RPC 2.0 MCP server
    ├── src/scanner.mjs              # Polyglot repo auto-scanner
    ├── src/ui-template.mjs          # 100% offline standalone visual Studio HTML generator
    └── examples/acme-saas.json      # Synthetic 2-env example spec (passes --strict)
```

---

## License

[MIT](LICENSE) © 2026 Manuel Parra
