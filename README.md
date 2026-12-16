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
    <img src="https://img.shields.io/badge/MCP_%2B_mcpfs-19_tools-8b5cf6?style=flat-square" alt="MCP + mcpfs 19 tools" />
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

## What `infra-lens` Does — and Does Not Do

**In plain language:** `infra-lens` reads a single portable JSON description of your system (`infra-spec.json` — either auto-scanned from your repo or authored with our AI audit skills) and turns it into an interactive offline diagram, capacity & cost calculators, a plain-text Mermaid diagram, a Markdown report, PR diff comments, and local tools your AI agents can query.

| What it **does** | What it **does not** do |
| :--- | :--- |
| Turns one repo-grounded JSON spec into an offline HTML Studio, **Mermaid diagrams**, Markdown reports, and Jira/Linear CSV tickets. | **Does not deploy or provision** cloud infrastructure (it complements Terraform, Pulumi, CDK, or Bicep — it never mutates cloud resources). |
| Simulates rolling-deploy DB pools, serverless concurrency, K8s replicas, illustrative monthly costs, and single-node failure blast radius locally. | **Does not connect to live cloud accounts**, billing APIs, or production clusters — everything runs 100% locally with zero network calls or credentials. |
| Exposes architecture data to AI coding agents via a local stdio MCP server (`19` tools), `openai/mcpfs`, and UNIX CLI (`grep` / `jq`). | **Does not replace live APM, observability, or CVE/secret scanners** — automatic scan findings are heuristic first drafts meant for an engineer or agent to review. |

---

## Why `infra-lens`?

Most infrastructure docs rot in stale diagrams, spreadsheets, and scattered ADRs. `infra-lens` uses a **Single-Core, Zero-Dependency** architecture (`src/core.mjs`) so your visual topology, blast-radius failure simulator, mathematical capacity/cost models, Mermaid & Markdown exports, PR diff comments, UNIX CLI (`grep`/`jq`), and AI coding agents (via **MCP** & **`openai/mcpfs`**) all read the **exact same truth** — with zero cloud lock-in and zero external CDN dependencies.

### Key Capabilities

- **100% Offline Standalone Visual Studio (`.html`) + Export SVG / PNG / Mermaid** — Zero external CDN scripts, built-in **Dark / Light mode**, English & Spanish i18n, monochrome-first cards with crisp selection rings, rounded orthogonal SVG edges with **interactive hover-focus path highlighting**, **Zoom / Drag-to-Pan**, keyboard shortcuts (`1–6`, `T`, `B`, `+/-`, `Esc`, `/`), hot **Import / Export JSON**, one-click **Export SVG & 2× Retina PNG**, and **Mermaid export** (`export-mermaid` CLI, `infra_export_mermaid` MCP tool, and Studio `Mermaid` button) so models and agents can read topologies directly without inferring them from HTML.
- **Interactive Blast-Radius Failure Simulator (`B` / `#blast=<node>`)** — Answer *"What fails if PostgreSQL or ALB goes down?"* directly on the canvas, via CLI (`infra-lens blast-radius`), or via MCP (`infra_blast_radius`). Highlights the failed origin (`DOWN`), direct (`HOP 1`) and transitive (`HOP 2`) impacted components, impacted L3 child views, and all linked SPOF/failover findings.
- **Deterministic Zero-Dependency Auto-Layout Engine (`infra-lens layout`)** — Author coordinate-less specs (omit `x/y/w/h` and edge `pts`) and let `src/layout.mjs` place layered columns, enclosing zones, and **Liang-Barsky obstacle-avoiding orthogonal edges** automatically with zero edge-node crossings.
- **IcePanel-Style C4 Drill-Down & Numbered Flow Playback** — Double-click any service with a `⊞ N` badge (or click **Open Internals** in the Inspector) to drill from L2 Containers into **C4 Level 3/4 Service Internals** with breadcrumb trails (`Esc` to step back), dashed **External Boundary** context nodes (`EXT`), and **step-by-step numbered flow playback** (`◀` / `▶`) that seamlessly flies across L2 and L3 views.
- **Recursive Environment Compare A ⇄ B & PR Architecture Diff Action** — Compare any two topologies (`Current VPS → Recommended Cloud`, `Staging → Prod`) via **Flip A ⇄ B**, **Stacked**, or **Side-by-Side** mode, drill recursively into **L3 Internal Diffs**, export structured ADR Diff JSON & **Jira / Linear CSV** tickets, or drop the reusable **`.github/actions/infra-diff`** GitHub Action into any repo to post sticky PR comments with Topology Delta, Rolling-Deploy Capacity Check, Cost Delta, and Critical Findings Gates.
- **Polymorphic Capacity & Cost Simulators** — Supports `connection-pool` (SQL rolling-deploy math with multi-segment stacked capacity breakdown), `serverless-concurrency` (Lambda/DynamoDB/SQS), `k8s-replicas` (pods/vCPU/maxSurge), and declarative `formula` FinOps cost models with `%` share bars — mathematically identical across Studio UI, CLI, PR Action, and MCP.
- **Build Like MCP, Consume Like UNIX** — Run zero-clone via **`npx github:th3nolo/infra-lens`**, persist scan history with **`scan --save` + `changes`**, run as a local stdio JSON-RPC 2.0 MCP server (**19 tools**, **`12 + 2N + V` virtual resources** including `.mmd` Mermaid diagrams, 2 dynamic prompts), mount as a filesystem with [`openai/mcpfs`](https://github.com/openai/mcpfs), or materialize portable `.sh`/`.ps1` wrappers on Windows/macOS/Linux.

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

### Data-Flow Architecture

```mermaid
flowchart LR
    Repo["Any Local Repository\n(Node / Py / Go / .NET / Java / Rust\nTerraform / CDK / Bicep / Helm / Docker)"]
    Scan["infra-lens scan + layout\n(Auto-Layout · AI Audit Skills)"]
    Spec[("infra-spec.json\n(Portable v2.2 Contract)")]
    Core["src/core.mjs + src/layout.mjs\n(Single Source of Truth · 0 deps)"]

    Studio["1. Offline Visual Studio (.html)\nC4 L2→L3 · Blast Radius · SVG/PNG/Mermaid"]
    Action["2. PR Diff GitHub Action + Reports\nSticky PR Comments · Markdown · Mermaid (.mmd)"]
    Cli["3. UNIX CLI (--ndjson / --tsv)\nlayout · blast-radius · export-mermaid · CSV"]
    Mcp["4. Stdio MCP Server\n19 Tools · 12+2N+V Resources · openai/mcpfs"]

    Repo --> Scan --> Spec --> Core
    Core --> Studio
    Core --> Action
    Core --> Cli
    Core --> Mcp
```

### Concurrency & Process Execution Model

`infra-lens` uses **zero worker threads, zero cluster workers, and zero shared mutable memory**. Each CLI invocation or `infra-lens mcp` server runs in a single Node.js process (`infra-lens/src/mcp-server.mjs`): it reads JSON-RPC lines sequentially from `stdin` via one `readline` loop, reloads `infra-spec.json` synchronously via `readFileSync` on every call, and dispatches **strictly one request at a time**. To handle concurrent agents or higher throughput, run **more independent processes** against the same read-only spec file.

```mermaid
flowchart TB
    Spec[("infra-spec.json\n(Read-only file on disk · hot-reloaded per call)")]

    subgraph P1["MCP Process 1 (Agent / IDE Client A)"]
      direction TB
      R1["stdin readline loop\n(1 request at a time)"] --> D1["sync dispatchTool()\n+ readFileSync(spec)"] --> O1["stdout JSON-RPC response"]
    end

    subgraph P2["MCP Process 2 (Agent / mcpfs Client B)"]
      direction TB
      R2["stdin readline loop\n(1 request at a time)"] --> D2["sync dispatchTool()\n+ readFileSync(spec)"] --> O2["stdout JSON-RPC response"]
    end

    subgraph P3["CLI / CI Process 3 (One-Shot Shell / PR Action)"]
      direction TB
      C3["infra-lens CLI / run.mjs\n(stateless single execution)"]
    end

    Spec -.->|"readFileSync()"| D1
    Spec -.->|"readFileSync()"| D2
    Spec -.->|"readFileSync()"| C3
```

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
```

### What a scan covers

The scan reports how many files it analyzed and why it skipped the rest. Inspect `project.coverage` in the JSON spec or read the `coverage.json` resource over MCP. When writing JSON to stdout, the CLI sends the skip notice to stderr so the JSON stays parseable.

The scanner reads C, C++, Objective-C and assembly alongside the other supported languages. It follows literal Makefile, Kbuild and Kconfig references without executing the build. Each build edge cites the line where the target appears, including targets in multiline assignments. For large native graphs, use the directory cards or search for a module path in Studio. Open a module to browse its incoming, outgoing and internal references. [Coverage and classification details](infra-lens/README.md#reading-a-scan) explain which files can influence the result.

The scan separates all analyzed sources from the files used to identify the stack. Studio groups repeated native findings by file and API. Expand a row to review individual locations. Ticket exports keep every match across all pages. For a complete Markdown table, use `export-md --full-findings`. See [Reading a large report](infra-lens/README.md#reading-a-large-report).

An automatic scan leaves costs, capacity, access policies and compliance unassessed. Supply those sections in an authored spec to use the corresponding reports and simulations. The [Acme example](infra-lens/examples/acme-saas.json) includes them.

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
| **UNIX CLI + Local MCP / `openai/mcpfs`** | ✅ **19 MCP tools + Mermaid export + `changes` + `mcpfs` + NDJSON/TSV** | ✅ LikeC4 includes MCP server + CLI | ❌ SaaS integrations | ❌ SaaS APIs | ❌ No native `mcpfs` | ✅ CLI + CI integrations |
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

# Persist scans between runs and diff what changed over time (nodes, edges, findings)
node infra-lens/bin/infra-lens.mjs scan . --save
node infra-lens/bin/infra-lens.mjs changes --json

# Export any L2 environment, L3 service view, or all views as Mermaid (directly readable by models & agents)
node infra-lens/bin/infra-lens.mjs export-mermaid --spec infra-lens/examples/acme-saas.json --env recommended
node infra-lens/bin/infra-lens.mjs export-mermaid --spec infra-lens/examples/acme-saas.json --view recommended-api --flow web
node infra-lens/bin/infra-lens.mjs export-mermaid --spec infra-lens/examples/acme-saas.json --all --out diagrams.md

# Export an agent-ready ADR diff (top-level environments OR L3 internal views) & Jira/Linear CSV tickets
node infra-lens/bin/infra-lens.mjs diff --spec infra-lens/examples/acme-saas.json --fromEnv staging --toEnv recommended --out diff.json
node infra-lens/bin/infra-lens.mjs diff --spec infra-lens/examples/acme-saas.json --fromView staging-api --toView recommended-api
node infra-lens/bin/infra-lens.mjs tickets --spec infra-lens/examples/acme-saas.json --format jira-csv --out tickets.csv
```

### Local Stdio MCP Server & `openai/mcpfs`

The [MCP scope decision](docs/mcp-scope.md) explains which evidence a future architecture query should return and which actions stay with the client.

Exposes **19 MCP tools** (including `infra_changes`, `infra_export_mermaid`, `infra_layout`, and `infra_blast_radius`) and **`12 + 2N + V` live resources** (`summary.md`, `findings.ndjson`, `tickets-jira.csv`, `topology-<env>.json`, `diagram-<env>.mmd`, `internals-<viewId>.json`, etc.) over stdio JSON-RPC 2.0.

> **MCP Server Execution Model:** `infra-lens/src/mcp-server.mjs` runs a single `readline` loop over stdio and dispatches each request synchronously to `dispatchTool`, reloading the spec from disk with `readFileSync` on every call (so spec edits are picked up immediately without restarting). There are no worker threads, cluster pools, or child-process pools — requests execute strictly **one at a time per process**, and you scale horizontally by spawning **additional MCP server processes** (e.g., one process per agent/client) with zero shared mutable state.

Mount live resources as a local UNIX filesystem via [`openai/mcpfs`](https://github.com/openai/mcpfs):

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
| **[`infra-lens-onboarding`](.agents/skills/infra-lens-onboarding/SKILL.md)** | End-to-end orchestration workflow, `v2.2` JSON schema reference (optional auto-layout coordinates, C4 L3 `views`, `flowSteps`, blast-radius), 18-tool CLI/MCP/`mcpfs` guide, and recursive strict geometric validator (`validate-spec.mjs`). |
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
    ├── src/engine.mjs               # Node loader + dynamic MCP TOOL_DEFINITIONS (19 tools)
    ├── src/mcp-server.mjs           # Local stdio JSON-RPC 2.0 MCP server
    ├── src/scanner.mjs              # Polyglot repo auto-scanner
    ├── src/ui-template.mjs          # 100% offline visual Studio HTML generator (SVG/PNG + Blast Radius)
    └── examples/acme-saas.json      # Synthetic 2-env example spec (passes --strict)
```

---

## Acknowledgments

Thanks to **Paola** and **[@semantic-debt](https://github.com/semantic-debt)** for the thoughtful review in [#1](https://github.com/th3nolo/infra-lens/issues/1), [#2](https://github.com/th3nolo/infra-lens/pull/2), and [#3](https://github.com/th3nolo/infra-lens/issues/3)–[#6](https://github.com/th3nolo/infra-lens/issues/6) that drove the plain-language scope overview, concurrency diagram, MCP process-scaling docs, native Mermaid export, manifest-based package discovery, repository-kind rule gating, structured finding evidence, and persisted scan graph diffing (`scan --save` / `changes`).

---

## License

[MIT](LICENSE) © 2026 Manuel Parra
