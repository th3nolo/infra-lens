<div align="center">
  <img src="assets/logo.svg" alt="infra-lens logo" width="88" height="88" />
  <h1>infra-lens</h1>
  <p><strong>Turn any codebase into an offline interactive Infra Studio, blast-radius simulator, capacity/cost engine, auto-layout CLI, and MCP / <code>openai/mcpfs</code> server — from one portable JSON spec.</strong></p>

  <p>
    <a href="https://th3nolo.github.io/infra-lens/"><strong>▶ Try Live Studio</strong></a> •
    <a href="#-30-second-quickstart">Quickstart</a> •
    <a href="#-how-it-works">Architecture</a> •
    <a href="#-pr-architecture-diff-github-action">PR Diff Action</a> •
    <a href="#%EF%B8%8F-how-it-compares">Comparison</a> •
    <a href="#-cli-mcp--openaimcpfs">CLI &amp; MCP</a> •
    <a href="#-ai-agent-skills">Agent Skills</a>
  </p>

  <p>
    <a href="https://th3nolo.github.io/infra-lens/"><img src="https://img.shields.io/badge/%E2%96%B6_Try_Live_Studio-GitHub_Pages-8b5cf6?style=flat-square&logo=githubpages&logoColor=white" alt="Try Live Studio" /></a>
    <a href="https://github.com/th3nolo/infra-lens/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/th3nolo/infra-lens/ci.yml?branch=main&style=flat-square&logo=github&label=CI" alt="CI Status" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node >=20" />
    <img src="https://img.shields.io/badge/dependencies-0-06b6d4?style=flat-square" alt="Zero Dependencies" />
    <img src="https://img.shields.io/badge/MCP_%2B_mcpfs-17_tools-8b5cf6?style=flat-square" alt="MCP + mcpfs 17 tools" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3b82f6?style=flat-square" alt="MIT License" /></a>
  </p>
</div>

<p align="center">
  <a href="https://th3nolo.github.io/infra-lens/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/studio-topology.png" />
      <source media="(prefers-color-scheme: light)" srcset="assets/studio-light.png" />
      <img src="assets/studio-topology.png" alt="infra-lens Offline Visual Infra Studio — Topology & Inspector" width="100%" />
    </picture>
  </a>
</p>

---

## 🧭 What It Does, In Plain Language

`infra-lens` reads a repository (or a JSON spec you write by hand) and describes the infrastructure behind it: which pieces exist, how they talk to each other, what happens when one of them fails, what capacity and cost look like, and where the risky spots are. You can read that description in a browser, as Markdown, as a Mermaid diagram, as JSON from a shell, or from an AI agent over MCP.

**What it does**

- Scans a repo for infrastructure signals (frameworks, datastores, queues, Docker, CI, Terraform / CDK / Bicep / Helm and similar files) and writes them to one portable `infra-spec.json`.
- Draws that spec as a 100% offline HTML studio, a Markdown report, or a Mermaid diagram.
- Simulates failure: pick a node, see what breaks directly and what breaks one or two hops later (`blast-radius`).
- Does capacity and cost arithmetic on the spec's own numbers (connection pools, serverless concurrency, replicas, monthly cost).
- Lists findings with `file:line` evidence and exports them as Jira or Linear CSV tickets.
- Serves the same data over a local stdio MCP server, so an agent can query the topology without parsing the HTML.

**What it does not do**

- **It does not talk to your cloud.** No provider credentials, no cloud API calls, no live billing, no telemetry. Everything comes from files in the repo and from numbers in the spec.
- **It is not a runtime monitor.** There is no drift detection and no "current state". A spec is a snapshot you regenerate.
- **It is not a security scanner.** It does not look for CVEs, exposed secrets, or dependency vulnerabilities.
- **It does not change infrastructure.** It never deploys, never runs `terraform apply`, never opens a port.
- **Its automatic findings are heuristics.** They come from templates, so on a library or CLI many of them will not apply, and a package with no manifest of its own can be missing from the scanned topology. Treat a scan as a first draft that a person or an agent has to review.
- **The MCP server answers one request at a time.** That is fine for a local agent session. See [Execution model and concurrency](#execution-model-and-concurrency) to scale it.

---

## Why `infra-lens`?

Most infrastructure docs rot in stale diagrams, spreadsheets, and scattered ADRs. `infra-lens` uses a **Single-Core, Zero-Dependency** architecture (`src/core.mjs`) so your visual topology, blast-radius failure simulator, mathematical capacity/cost models, Markdown reports, PR diff comments, UNIX CLI (`grep`/`jq`), and AI coding agents (via **MCP** & **`openai/mcpfs`**) all read the **exact same truth** — with zero cloud lock-in and zero external CDN dependencies.

### Key Capabilities

- **100% Offline Standalone Visual Studio (`.html`) + Export Clean SVG / 2× PNG** — Zero external CDN scripts, built-in **Dark / Light mode**, English & Spanish i18n, monochrome-first cards with crisp selection rings, rounded orthogonal SVG edges with **interactive hover-focus path highlighting**, **Zoom / Drag-to-Pan**, keyboard shortcuts (`1–6`, `T`, `B`, `+/-`, `Esc`, `/`), hot **Import / Export JSON**, and one-click **Export SVG & 2× Retina PNG** (CSS custom properties resolved inline for Figma, Notion, and GitHub, including side-by-side A/B composites in Compare Mode).
- **Interactive Blast-Radius Failure Simulator (`B` / `#blast=<node>`)** — Answer *"What fails if PostgreSQL or ALB goes down?"* directly on the canvas, via CLI (`infra-lens blast-radius`), or via MCP (`infra_blast_radius`). Highlights the failed origin (`DOWN`), direct (`HOP 1`) and transitive (`HOP 2`) impacted components, impacted L3 child views, and all linked SPOF/failover findings.
- **Deterministic Zero-Dependency Auto-Layout Engine (`infra-lens layout`)** — Author coordinate-less specs (omit `x/y/w/h` and edge `pts`) and let `src/layout.mjs` place layered columns, enclosing zones, and **Liang-Barsky obstacle-avoiding orthogonal edges** automatically with zero edge-node crossings.
- **IcePanel-Style C4 Drill-Down & Numbered Flow Playback** — Double-click any service with a `⊞ N` badge (or click **Open Internals** in the Inspector) to drill from L2 Containers into **C4 Level 3/4 Service Internals** with breadcrumb trails (`Esc` to step back), dashed **External Boundary** context nodes (`EXT`), and **step-by-step numbered flow playback** (`◀` / `▶`) that seamlessly flies across L2 and L3 views.
- **Recursive Environment Compare A ⇄ B & PR Architecture Diff Action** — Compare any two topologies (`Current VPS → Recommended Cloud`, `Staging → Prod`) via **Flip A ⇄ B**, **Stacked**, or **Side-by-Side** mode, drill recursively into **L3 Internal Diffs**, export structured ADR Diff JSON & **Jira / Linear CSV** tickets, or drop the reusable **`.github/actions/infra-diff`** GitHub Action into any repo to post sticky PR comments with Topology Delta, Rolling-Deploy Capacity Check, Cost Delta, and Critical Findings Gates.
- **Polymorphic Capacity & Cost Simulators** — Supports `connection-pool` (SQL rolling-deploy math with multi-segment stacked capacity breakdown), `serverless-concurrency` (Lambda/DynamoDB/SQS), `k8s-replicas` (pods/vCPU/maxSurge), and declarative `formula` FinOps cost models with `%` share bars — mathematically identical across Studio UI, CLI, PR Action, and MCP.
- **Agent-Readable Mermaid Export (`infra-lens export-mermaid`)** — Render any environment or C4 L3 view as a Mermaid `flowchart`: zones become subgraphs, node status becomes a `classDef`, dashed spec edges stay dashed. A model can read the topology as text instead of inferring it from the Studio HTML, and the output renders in GitHub Markdown, the Mermaid CLI, and `mermaid.parse`.
- **Build Like MCP, Consume Like UNIX** — Run zero-clone via **`npx github:th3nolo/infra-lens`**, run as a local stdio JSON-RPC 2.0 MCP server (**17 tools**, **`12 + N + V` virtual resources**, 2 dynamic prompts), mount as a filesystem with [`openai/mcpfs`](https://github.com/openai/mcpfs), or materialize portable `.sh`/`.ps1` wrappers on Windows/macOS/Linux.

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
      <sub>Visual node/edge deltas (<code>+NEW</code> / <code>−DEL</code> / <code>ΔMOD</code>), recursive L3 internal diffs, and one-click ADR Diff JSON, SVG/PNG &amp; Agent Prompt export.</sub>
      <br /><br />
      <img src="assets/studio-compare.png" alt="Compare Mode and Architectural Diff" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Interactive Blast-Radius Failure Simulator (<code>B</code>)</strong><br />
      <sub>Trace direct (<code>HOP 1</code>) and transitive (<code>HOP 2+</code>) failure propagation, impacted L3 internals, and linked SPOF findings in one click.</sub>
      <br /><br />
      <img src="assets/studio-blast.png" alt="Interactive Blast-Radius Failure Simulator" width="100%" />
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
  <summary><strong>Preview Light Mode Studio</strong> (auto-switches with your GitHub theme in the hero above, press <code>T</code> in the Studio, or <a href="https://th3nolo.github.io/infra-lens/">try it live on GitHub Pages</a>)</summary>
  <br />
  <img src="assets/studio-light.png" alt="infra-lens Offline Visual Infra Studio — Light Mode" width="100%" />
</details>

---

## 🏗 How It Works

```mermaid
flowchart LR
    Repo["Any Local Repository\n(Node / Py / Go / .NET / Java / Rust\nTerraform / CDK / Bicep / Helm / Docker)"]
    Scan["infra-lens scan + layout\n(Auto-Layout · AI Audit Skills)"]
    Spec[("infra-spec.json\n(Portable v2.2 Contract)")]
    Core["src/core.mjs + src/layout.mjs\n(Single Source of Truth · 0 deps)"]

    Studio["1. Offline Visual Studio (.html)\nC4 L2→L3 · Blast Radius · SVG/PNG Export"]
    Action["2. PR Diff GitHub Action + Report (.md)\nSticky PR Comments · Overflow & Risk Gates"]
    Cli["3. UNIX CLI (--ndjson / --tsv)\nlayout · blast-radius · diff · Jira/Linear CSV"]
    Mcp["4. Stdio MCP Server\n17 Tools · 12+N+V Resources · openai/mcpfs"]

    Repo --> Scan --> Spec --> Core
    Core --> Studio
    Core --> Action
    Core --> Cli
    Core --> Mcp
```

### Execution Model and Concurrency

`infra-lens` runs no server, no daemon and no background workers. Every entry point is a short-lived Node.js process that reads a spec, answers, and exits. The MCP server is the only long-lived mode, and it handles **one request at a time**: a single `readline` loop over stdin hands each line to `dispatchTool`, which runs synchronously and reloads the spec from disk on every call. There are no worker threads, no thread pool and no async I/O anywhere in `src/`, so more concurrent requests means **more server processes**, not more threads.

```mermaid
flowchart LR
    subgraph Clients["MCP client / agent"]
        R1["request A"]
        R2["request B"]
    end

    subgraph P1["infra-lens mcp, process 1"]
        L1["readline loop<br/>over stdin"] --> D1["dispatchTool()<br/>synchronous, no await"]
        D1 --> S1[("readFileSync<br/>+ JSON.parse<br/>per call")]
    end

    subgraph P2["infra-lens mcp, process 2"]
        L2["readline loop<br/>over stdin"] --> D2["dispatchTool()<br/>synchronous, no await"]
        D2 --> S2[("readFileSync<br/>+ JSON.parse<br/>per call")]
    end

    Spec[("infra-spec.json")]
    Cli["CLI command<br/>one process per invocation"]

    R1 --> L1
    R2 --> L2
    S1 --> Spec
    S2 --> Spec
    Cli --> Spec
```

- **One request at a time per process.** Requests on one stdio connection are serialized: the next request waits until the previous response is written.
- **Scale out with processes.** Run N server processes (one MCP entry per agent session, or one per `openai/mcpfs` mount) to serve N concurrent requests. Each process holds its own view of the spec.
- **Spec reload per call.** `dispatchTool` re-reads and re-parses the spec file on every call, so a spec edit is picked up without a restart. At high call rates that re-parse is the first thing to feel slow; caching the parsed spec in the process would remove it.
- **The CLI and the Studio are stateless.** `infra-lens <command>` is a single process that exits, and the generated Studio HTML is a static file with no backend at all.


---

## ⚡ 30-Second Quickstart

Requires **Node.js >= 20** (no `npm install` needed — **zero dependencies**).

### Zero-Clone via `npx`

Run directly against any local repository without cloning `infra-lens`:

```bash
# 1. Auto-scan your repo into a starter infra-spec.json
npx github:th3nolo/infra-lens scan . --name "MyProject" --org "MyOrg" --out infra-spec.json

# 2. Run deterministic zero-crossing orthogonal auto-layout
npx github:th3nolo/infra-lens layout --spec infra-spec.json --force --out infra-spec.json

# 3. Build the 100% offline standalone visual Studio HTML (with Blast Radius & SVG/PNG export)
npx github:th3nolo/infra-lens build-ui --spec infra-spec.json --out infra-studio.html

# 4. Run a Blast-Radius failure simulation directly from the terminal
npx github:th3nolo/infra-lens blast-radius --spec infra-spec.json --node db

# 5. Export the same topology as Mermaid for docs, PRs, or an AI agent
npx github:th3nolo/infra-lens export-mermaid --spec infra-spec.json --env recommended --out infra.mmd
```

### Or Clone & Explore the Included Demo

```bash
git clone https://github.com/th3nolo/infra-lens.git
cd infra-lens

# 1. Validate the included synthetic example strictly (0 errors, 0 warnings)
node .agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs infra-lens/examples/acme-saas.json --strict

# 2. Build the 100% offline standalone visual Studio HTML and open it in any browser
node infra-lens/bin/infra-lens.mjs build-ui --spec infra-lens/examples/acme-saas.json --out infra-lens/dist/acme-saas-studio.html

# 3. Export the structured Markdown report
node infra-lens/bin/infra-lens.mjs export-md --spec infra-lens/examples/acme-saas.json --out infra-lens/dist/acme-saas-infra.md
```

> **Privacy by Default:** `infra-lens/specs/`, `infra-lens/dist/`, and `infra-lens/.mcpfs/` are gitignored so private architecture specs and vulnerability audits are never accidentally committed.

---

## 🔁 PR Architecture Diff GitHub Action

Automatically diff your `infra-spec.json` on every pull request and post a sticky PR comment (plus `$GITHUB_STEP_SUMMARY`) covering **Topology Delta (L2 + L3)**, **Rolling-Deploy Capacity Utilization (`OVERFLOW` alerts)**, **Monthly Cost Delta**, and **New / Resolved Critical Findings** — with **zero npm dependencies**.

```yaml
name: Infra Architecture PR Diff

on:
  pull_request:
    paths:
      - "infra-spec.json"

permissions:
  contents: read
  pull-requests: write

jobs:
  infra-diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - name: Extract base branch spec
        run: git show "origin/${{ github.base_ref }}:infra-spec.json" > /tmp/base-infra-spec.json || cp infra-spec.json /tmp/base-infra-spec.json

      - name: Run infra-lens PR Architecture Diff
        uses: th3nolo/infra-lens/.github/actions/infra-diff@main
        with:
          base-spec: /tmp/base-infra-spec.json
          head-spec: infra-spec.json
          fail-on-overflow: "true"
          fail-on-critical: "false"
          post-comment: "true"
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

> **Single-spec mode:** Omit `base-spec` and pass `from-env` / `to-env` (e.g. `staging` → `recommended`) to diff two environments inside a single spec file.

---

## ⚖️ How It Compares

`infra-lens` is not a general-purpose drawing whiteboard or a live cloud-billing scraper — it is an **offline-first architecture, blast-radius, capacity/cost, and SRE audit engine** driven by one repo-grounded JSON contract.

| Capability | **`infra-lens`** | **LikeC4 / Structurizr** | **IcePanel / Ilograph** | **Cloudcraft / Brainboard** | **Eraser.io / D2 / Mermaid** | **Infracost** |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Primary Focus** | Repo-grounded SRE audit, blast-radius, topology diff, capacity + FinOps studio | Architecture-as-Code & multi-level C4 models | Interactive C4 SaaS / perspective drill-downs | Live cloud account visualization / visual Terraform | Text-to-diagram & collaborative engineering docs | Exact Terraform FinOps cost diffs in CI/PRs |
| **100% Offline Single-File HTML, Zero Deps** | ✅ **Yes (`0` npm deps + Live Pages)** | ⚠️ Local CLI/SPA build (Node toolchain) | ❌ SaaS (Ilograph has paid Desktop app) | ❌ Cloud SaaS | ⚠️ D2/Mermaid CLI yes; Eraser is SaaS | ⚠️ CLI binary + pricing API |
| **Drill-Down C4 L2→L3 + Numbered Flows** | ✅ **Breadcrumbs, `EXT` boundary, step playback** | ✅ Multi-level C4 views + dynamic views | ✅ Interactive C4 drill-down + flows | ❌ Single-level cloud canvas | ❌ Static diagrams | ❌ No |
| **Blast-Radius Simulator & SVG/PNG Export** | ✅ **Hop 1/2 impact + inline SVG & 2× PNG** | ⚠️ Diagram export; no blast simulator | ⚠️ Perspective filter + export | ⚠️ Cloud diagram export | ⚠️ Static SVG/PNG export | ❌ No |
| **Environment Compare A ⇄ B + PR Diff Action** | ✅ **Recursive L2+L3 + Sticky PR Action** | ⚠️ Git text diff | ⚠️ Branch/version views | ⚠️ Brainboard Git/TF diff | ❌ Static / manual | 💰 Cost diff only |
| **Rolling-Deploy Capacity + Cost Simulators** | ✅ **SQL / FaaS / K8s + FinOps** | ❌ No | ❌ No | 💰 Cloudcraft live AWS/Azure cost; no pool math | ❌ No | 💰 Deep vendor SKU pricing; no capacity math |
| **Code-Evidenced SRE Audit (`file:line` → Tickets)** | ✅ **IAM, ILB, GDPR, Jira/Linear CSV** | ❌ No | ❌ No | ❌ No | ❌ No | ❌ No |
| **Layout & Geometry Approach** | **Deterministic zero-dep auto-layout (`layout`) + recursive Liang-Barsky validator** | Automatic Graphviz / WASM C4 auto-layout | Drag-and-drop canvas / auto-perspective layout | Isometric 3D/2D manual & imported canvas | Auto-layout (D2/Mermaid) or hybrid canvas | N/A (CLI / PR table) |
| **UNIX CLI + Local MCP / `openai/mcpfs`** | ✅ **17 MCP tools + `mcpfs` + NDJSON/TSV** | ✅ LikeC4 includes MCP server + CLI | ❌ SaaS integrations | ❌ SaaS APIs | ❌ No native `mcpfs` | ✅ CLI + CI integrations |
| **License / Hosting** | **MIT · 100% Local** | MIT (LikeC4) / Open-Core (Structurizr) | Commercial SaaS (Free tiers) | Commercial SaaS | OSS (D2/Mermaid) / Commercial (Eraser) | Apache 2.0 CLI + Cloud |

> **When to pair `infra-lens` with other tools:** Use **LikeC4** or **Ilograph** when authoring sprawling multi-team L1–L4 C4 catalogs; use **Infracost** in CI when pricing 500+ exact Terraform SKUs; use **`infra-lens`** when you want one zero-dependency spec that turns a codebase audit into an offline interactive topology & blast-radius studio (with SVG/PNG export), PR architecture diff gate, rolling-deploy capacity simulator, executive Markdown report, Jira/Linear backlog, and `openai/mcpfs`-mountable AI context.

---

## 🔌 CLI, MCP & `openai/mcpfs`

### UNIX Console Pipelines (`--ndjson` / `--tsv` / `--json`)

```bash
# Pipe critical findings into jq or grep
node infra-lens/bin/infra-lens.mjs findings --spec infra-lens/examples/acme-saas.json --sev critical --ndjson | jq -r '"\(.id)\t\(.file)\t\(.title)"'

# Run deterministic zero-crossing orthogonal auto-layout on a coordinate-less or updated spec
node infra-lens/bin/infra-lens.mjs layout --spec infra-lens/examples/acme-saas.json --force --out layout.json

# Simulate failure blast radius ("What fails if db or alb goes down?")
node infra-lens/bin/infra-lens.mjs blast-radius --spec infra-lens/examples/acme-saas.json --env recommended --node db --json
node infra-lens/bin/infra-lens.mjs blast-radius --spec infra-lens/examples/acme-saas.json --env recommended --node alb --tsv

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

# Export the topology as Mermaid (agent-readable, no HTML parsing needed)
node infra-lens/bin/infra-lens.mjs export-mermaid --spec infra-lens/examples/acme-saas.json --env recommended --out infra.mmd
node infra-lens/bin/infra-lens.mjs export-mermaid --spec infra-lens/examples/acme-saas.json --view recommended-api --direction TD
node infra-lens/bin/infra-lens.mjs export-mermaid --spec infra-lens/examples/acme-saas.json --all --out all-envs.mmd
```

### Local Stdio MCP Server & `openai/mcpfs`

Exposes **17 MCP tools** (including `infra_layout` and `infra_blast_radius`) and **`12 + N + V` live resources** (`summary.md`, `findings.ndjson`, `tickets-jira.csv`, `topology-<env>.json`, `view-<id>.json`, etc.) over stdio JSON-RPC 2.0. Mount them as a local UNIX filesystem via [`openai/mcpfs`](https://github.com/openai/mcpfs):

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
| **[`infra-lens-onboarding`](.agents/skills/infra-lens-onboarding/SKILL.md)** | End-to-end orchestration workflow, `v2.2` JSON schema reference (optional auto-layout coordinates, C4 L3 `views`, `flowSteps`, blast-radius), 17-tool CLI/MCP/`mcpfs` guide, and recursive strict geometric validator (`validate-spec.mjs`). |
| **[`infra-audit-blueprint`](.agents/skills/infra-audit-blueprint/SKILL.md)** | Deep-dive 6-pillar SRE audit runbook parameterized by archetype (Self-Hosted→Cloud, Serverless FaaS, Managed Containers/SQL, Kubernetes Microservices, No-PII Internal). |

Copy `.agents/skills/` into any workspace using Antigravity, Claude Code, Codex, or Cursor to run consistent, code-evidenced infrastructure audits on any project.

---

## 📂 Repository Layout

```text
.
├── package.json                     # Zero-clone npx root package (`infra-lens` bin, v2.2.0)
├── .agents/skills/
│   ├── infra-lens-onboarding/       # Onboarding skill, v2.2 schema, CLI/mcpfs guide & strict validator
│   └── infra-audit-blueprint/       # 6-pillar deep-dive audit blueprint (references 01–06)
├── .github/
│   ├── actions/infra-diff/          # Reusable PR Architecture Diff GitHub Action (0 deps)
│   └── workflows/
│       ├── ci.yml                   # Automated strict spec, layout, blast-radius, PR diff & MCP CI
│       └── pages.yml                # Live Interactive GitHub Pages Studio deployment
├── assets/                          # Vector logo + high-res Studio UI screenshots
└── infra-lens/                      # Zero-dependency Node.js (>=20) toolkit
    ├── bin/infra-lens.mjs           # UNIX CLI + stdio MCP entrypoint
    ├── src/core.mjs                 # Pure browser + Node engine (Single Source of Truth + blast radius)
    ├── src/layout.mjs               # Deterministic auto-layout & Liang-Barsky orthogonal edge router
    ├── src/engine.mjs               # Node loader + dynamic MCP TOOL_DEFINITIONS (17 tools)
    ├── src/mcp-server.mjs           # Local stdio JSON-RPC 2.0 MCP server
    ├── src/mermaid.mjs              # Mermaid flowchart exporter (agent-readable topology)
    ├── src/scanner.mjs              # Polyglot repo auto-scanner
    ├── src/ui-template.mjs          # 100% offline visual Studio HTML generator (SVG/PNG + Blast Radius)
    └── examples/acme-saas.json      # Synthetic 2-env example spec (passes --strict)
```

---

## License

[MIT](LICENSE) © 2026 Manuel Parra
