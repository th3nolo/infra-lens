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

- **100% Offline Standalone Visual Studio (`.html`)** — Zero external CDN scripts, built-in **Dark / Light mode**, English & Spanish i18n, tinted category icon tiles, rounded orthogonal SVG edges with **interactive hover-focus path highlighting**, **Zoom / Drag-to-Pan**, keyboard shortcuts (`1–6`, `T`, `+/-`, `/`), and hot **Import / Export JSON**.
- **Environment Diff & Agent-Ready ADR Export** — Compare any two topologies (`Current VPS → Recommended Cloud`, `Staging → Prod`) via **Flip A ⇄ B**, **Stacked**, or **Side-by-Side** mode, export structured ADR Diff JSON, and generate component-linked **Jira / Linear CSV** tickets.
- **Polymorphic Capacity & Cost Simulators** — Supports `connection-pool` (SQL rolling-deploy math with multi-segment stacked capacity breakdown), `serverless-concurrency` (Lambda/DynamoDB/SQS), `k8s-replicas` (pods/vCPU/maxSurge), and declarative `formula` FinOps cost models with `%` share bars — mathematically identical across Studio UI, CLI, and MCP.
- **Polyglot Repo Auto-Scanner & Strict Geometry Validator** — Scans Node/TS, Python, Go, .NET, Java/Kotlin, Rust, Terraform, AWS CDK, SAM/CloudFormation, Bicep, Pulumi, Helm/K8s, Docker, and CI pipelines; validates specs with **Liang-Barsky segment-vs-node intersection detection**.
- **Build Like MCP, Consume Like UNIX** — Run as a local stdio JSON-RPC 2.0 MCP server (13 tools, `11 + N` virtual resources, 2 dynamic prompts), mount as a filesystem with [`openai/mcpfs`](https://github.com/openai/mcpfs), or materialize portable `.sh`/`.ps1` wrappers on Windows/macOS/Linux.

---

## Visual Tour

<table>
  <tr>
    <td width="50%">
      <strong>Compare A ⇄ B &amp; Architectural Diff</strong><br />
      <sub>Visual node/edge deltas (<code>NEW</code> / <code>REMOVED</code> / <code>CHANGED</code>) + one-click ADR Diff JSON &amp; Agent Prompt export.</sub>
      <br /><br />
      <img src="assets/studio-compare.png" alt="Compare Mode and Architectural Diff" width="100%" />
    </td>
    <td width="50%">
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
    Spec[("infra-spec.json\n(Portable v2.0 Contract)")]
    Core["src/core.mjs\n(Single Source of Truth · 0 deps)"]

    Studio["1. Offline Visual Studio (.html)\n6 Tabs · Compare A⇄B · Dark/Light"]
    Md["2. Executive Report (.md)\nTables · Risks · IAM · GDPR"]
    Cli["3. UNIX CLI (--ndjson / --tsv)\ngrep · jq · Jira/Linear CSV"]
    Mcp["4. Stdio MCP Server\n13 Tools · 11+N Resources · openai/mcpfs"]

    Repo --> Scan --> Spec --> Core
    Core --> Studio
    Core --> Md
    Core --> Cli
    Core --> Mcp
```

---

## ⚖️ How It Compares

| Capability | **`infra-lens`** | D2 / Mermaid | Infracost | Eraser / IcePanel | Manual ADRs |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **100% Offline, Open Source, Zero Dependencies** | ✅ Yes | ⚠️ Partial | ❌ No | ❌ SaaS | ✅ Yes |
| **Interactive Visual Topology + Compare A ⇄ B Diff** | ✅ Yes | ❌ Static SVG | ❌ No | ✅ Yes | ❌ No |
| **Polymorphic Capacity + Cost Simulators (SQL / FaaS / K8s)** | ✅ Yes | ❌ No | 💰 IaC Cost only | ❌ No | ❌ Manual |
| **Code-Grounded SRE Audit (IAM, ILB, GDPR, Self-Hosted)** | ✅ Yes | ❌ No | ❌ No | ❌ No | ⚠️ Manual |
| **Strict Geometry & Non-Crossing Edge Validator** | ✅ Liang-Barsky | ✅ Auto-layout | N/A | ✅ Canvas | ❌ No |
| **UNIX CLI (`grep`/`jq`) + MCP / `openai/mcpfs` + Jira/Linear CSV** | ✅ Native | ❌ No | ⚠️ CLI only | ❌ No | ❌ No |
| **Reusable AI Agent Audit Skills Included** | ✅ 2 Skills + 6 Guides | ❌ No | ❌ No | ❌ No | ❌ No |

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

# Export an agent-ready ADR diff & component-linked Jira/Linear CSV tickets
node infra-lens/bin/infra-lens.mjs diff --spec infra-lens/examples/acme-saas.json --fromEnv staging --toEnv recommended --out diff.json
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
| **[`infra-lens-onboarding`](.agents/skills/infra-lens-onboarding/SKILL.md)** | End-to-end orchestration workflow, `v2.0` JSON schema reference, CLI/MCP/`mcpfs` guide, and strict geometric/E2E validator (`validate-spec.mjs`). |
| **[`infra-audit-blueprint`](.agents/skills/infra-audit-blueprint/SKILL.md)** | Deep-dive 6-pillar SRE audit runbook parameterized by archetype (Self-Hosted→Cloud, Serverless FaaS, Managed Containers/SQL, Kubernetes Microservices, No-PII Internal). |

Copy `.agents/skills/` into any workspace using Antigravity, Claude Code, Codex, or Cursor to run consistent, code-evidenced infrastructure audits on any project.

---

## 📂 Repository Layout

```text
.
├── .agents/skills/
│   ├── infra-lens-onboarding/       # Onboarding skill, v2 schema, CLI/mcpfs guide & strict validator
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
