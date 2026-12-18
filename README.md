<div align="center">
  <img src="assets/logo.svg" alt="infra-lens" width="72" height="72" />
  <h1>infra-lens</h1>
  <p>Turn a repository into an offline architecture explorer, failure-path checker, PR diff gate, and local MCP server from one JSON file.</p>

  <p>
    <a href="https://th3nolo.github.io/infra-lens/"><strong>Live Demo</strong></a> ·
    <a href="#quickstart">Quickstart</a> ·
    <a href="#studio">Studio</a> ·
    <a href="#cli">CLI</a> ·
    <a href="#mcp-and-mcpfs">MCP &amp; mcpfs</a> ·
    <a href="#pr-diff-action">PR Action</a> ·
    <a href="#architecture">Architecture</a>
  </p>

  <p>
    <a href="https://github.com/th3nolo/infra-lens/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/th3nolo/infra-lens/ci.yml?branch=main&style=flat-square&label=CI" alt="CI" /></a>
    <img src="https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square" alt="Node >= 20" />
    <img src="https://img.shields.io/badge/dependencies-0-06b6d4?style=flat-square" alt="Zero dependencies" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3b82f6?style=flat-square" alt="MIT License" /></a>
  </p>
</div>

<br />

<p align="center">
  <a href="https://th3nolo.github.io/infra-lens/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/studio-topology.png" />
      <source media="(prefers-color-scheme: light)" srcset="assets/studio-light.png" />
      <img src="assets/studio-topology.png" alt="infra-lens Studio" width="100%" />
    </picture>
  </a>
</p>

`infra-lens` reads one local `infra-spec.json` (auto-scanned or hand-edited) and drives an offline HTML viewer, Mermaid/Markdown exports, CLI queries, PR diff comments, and a local MCP server. Runs on Node.js >= 20 with zero npm dependencies.

| What it does | What it does not do |
| :--- | :--- |
| Scans manifests, code, native builds, and IaC into `infra-spec.json`, then renders HTML, Mermaid, Markdown, and Jira/Linear CSVs. | Does not deploy or mutate cloud resources (use Terraform, Pulumi, CDK, or Bicep). |
| Evaluates static graph reachability and user-defined capacity/cost formulas locally. | Does not connect to cloud accounts, billing APIs, or live clusters. Zero credentials or network calls. |
| Exposes the spec via UNIX CLI (`--ndjson`, `--tsv`), a read-only stdio MCP server with optional repository access, `openai/mcpfs`, and a PR Action. | Does not replace live APM, observability, or CVE/secret scanners. Automatic scans leave costs, capacity, access policies, and compliance unassessed unless authored. |

## Quickstart

Run directly with `npx` (Node.js >= 20, no install):

```bash
# 1. Scan a repo into infra-spec.json (and save a snapshot for drift diffs)
npx github:th3nolo/infra-lens scan . --name "MyProject" --save --out infra-spec.json

# 2. Compute non-crossing orthogonal coordinates
npx github:th3nolo/infra-lens layout --spec infra-spec.json --force --out infra-spec.json

# 3. Build a single-file offline HTML Studio
npx github:th3nolo/infra-lens build-ui --spec infra-spec.json --out infra-studio.html

# 4. Trace what breaks if a node goes down
npx github:th3nolo/infra-lens blast-radius --spec infra-spec.json --node db
```

<details>
<summary>Or clone and run the bundled <code>acme-saas</code> example</summary>

```bash
git clone https://github.com/th3nolo/infra-lens.git
cd infra-lens

npm run validate:example
npm run example:ui       # -> infra-lens/dist/acme-saas-studio.html
npm run example:md       # -> infra-lens/dist/acme-saas-infra.md
npm run example:mermaid  # -> infra-lens/dist/acme-saas-infra.mmd
```

> `infra-lens/specs/`, `infra-lens/dist/`, `infra-lens/.mcpfs/`, and `.infra-lens/` are gitignored by default so private specs and scan history stay local.

</details>

### What a scan covers

- **Explicit coverage:** Every scan records how many files it analyzed and why it skipped the rest in `project.coverage` (also exposed as `coverage.json` over MCP). When writing JSON to `stdout`, skip notices go to `stderr` so pipes stay parseable.
- **Native builds & polyglot sources:** Reads JS/TS, Python, Go, Rust, Java, C#, C, C++, Objective-C, and assembly, plus literal `Makefile`, `Kbuild`, and `Kconfig` references without executing the build. Each build edge cites the line where the target appears. See [Reading a scan](infra-lens/README.md#reading-a-scan).
- **Large reports:** Studio groups repeated native findings by file and API, and lets you browse large native graphs via directory cards and module search. Ticket exports keep every match; use `export-md --full-findings` for an untruncated Markdown table. See [Reading a large report](infra-lens/README.md#reading-a-large-report).
- **Authored vs. scanned sections:** Automatic scans leave costs, capacity, access policies, and compliance unassessed. Supply those sections in an authored spec (like the [Acme example](infra-lens/examples/acme-saas.json)) to enable those reports and simulations.

## Studio

`build-ui` emits a single `.html` file with no external scripts or CDNs. Press `T` for dark/light mode, switch between English and Spanish, zoom/pan, import/export JSON, or export SVG, 2× PNG, and Mermaid.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/studio-drilldown.png" alt="C4 L3 drill-down and flow playback" width="100%" />
      <br />
      <strong>C4 L3 Drill-Down &amp; Flow Playback</strong><br />
      Double-click a service to inspect internals, external boundaries (<code>EXT</code>), and step through numbered flows.
    </td>
    <td width="50%" valign="top">
      <img src="assets/studio-compare.png" alt="Compare mode" width="100%" />
      <br />
      <strong>Environment Compare (A ⇄ B)</strong><br />
      Diff two environments or L3 views (<code>+NEW</code>, <code>−DEL</code>, <code>ΔMOD</code>) and export ADR JSON or Jira/Linear CSVs.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/studio-blast.png" alt="Blast-radius simulator" width="100%" />
      <br />
      <strong>Blast-Radius Reachability (<code>B</code>)</strong><br />
      Click a node to trace possible impacts, inspect the evidence or inference behind each step and see recorded contacts and linked findings.
    </td>
    <td width="50%" valign="top">
      <img src="assets/studio-capacity.png" alt="Capacity and cost simulator" width="100%" />
      <br />
      <strong>Capacity &amp; Cost Scenarios</strong><br />
      Model DB connection pools, serverless concurrency, K8s replicas, and monthly spend using the same math as the CLI.
    </td>
  </tr>
</table>

<details>
  <summary>Light mode preview</summary>
  <br />
  <img src="assets/studio-light.png" alt="infra-lens Studio in light mode" width="100%" />
</details>

## CLI

Every command accepts kebab-case flags or camelCase MCP keys and outputs text, `--json`, `--ndjson`, or `--tsv`.

### Scan and track drift

The scanner uses repository kind to decide which checks apply. Findings cite observed files and lines. A missing control cites the service signal when available and records the scope searched. Project-wide absences without a source signal have `file: null`. History stays in `.infra-lens/` when `--save` is passed.

The [scan guide](infra-lens/README.md#reading-a-scan) explains the Go package graph, import sites, and package roles. Vendored trees have a separate inventory. Add `--include-vendored` to review their native prompts separately.

Go scans cite HTTP and gRPC serving calls in `evidence.goListeners`. Recognized debug, metrics and administrative listeners stay in the inventory and cannot enable service checks on their own. `evidence.embeddedStores` separates in-process engines from network services and distinguishes package imports from open calls. Confirm the active engine, durable data path and restore procedure for your deployment.

Request-limit findings run per supported entry (Node/TS, Python, Java/JVM and Rust). For Go, inspect `evidence.goLimiters` and `evidence.requestBounds` for limiter configuration, connection caps, body sizes and batch limits. These signals leave request-path enforcement unverified. `project.appliedRules.skipped` explains coverage gaps, including in mixed-language projects.

```bash
node infra-lens/bin/infra-lens.mjs scan . --save
node infra-lens/bin/infra-lens.mjs changes --json
```

Use [`infra-lens why S1 --spec infra-spec.json`](infra-lens/README.md#explain-a-finding) to inspect the recorded rule, severity, evidence and revision for a finding in that report. Add `--include-excerpts` at scan time only if the report may contain source code.

### Assess an intended deployment

Compare a private service, a public deployment and a library consumer against one saved scan. Keep operator requirements separate from repository observations. The [production assessment guide](docs/production-assessments.md) covers the [example plan](infra-lens/examples/production-plan.json), source verification, per-entry controls, image builds and review history.

```sh
node infra-lens/bin/infra-lens.mjs assess --spec raw.json --plan infra-lens/examples/production-plan.json --out assessed.json
node infra-lens/bin/infra-lens.mjs findings --spec assessed.json --profile public --json
node infra-lens/bin/infra-lens.mjs build-ui --spec assessed.json --out assessed.html
```

See [evidence in adoption reviews](docs/assessment-evidence.md) for focused reviews, scenario estimates, scoped provider agreements, measured performance, ticket routing and offline checks of operational guidance.

To replay the [16-project regression suite](scripts/oss-regression/README.md) from a source checkout, run `pnpm run test:oss`. It fetches pinned Git objects and checks scans, source evidence and deployment decisions. Subsequent runs can use `pnpm run test:oss:offline`.

### Trace Go imports across repositories

Use [`go-resolve`](docs/go-repo-resolver.md) with a local catalog of pinned Git checkouts. It links observed imports to exact declared release snapshots and cites both sides. It reports unresolved edges separately and does not claim a verified build dependency or runtime call.

For a static graph across pinned local checkouts, use [`scan-org`](docs/org-scan.md).
It joins exact repository identities, preserves declaration sites and reports
unresolved names separately. A declaration is not proof of the resolved build
version or runtime traffic.

### Query, simulate, and export

Set `INFRA_LENS_SPEC` once (or pass `--spec <path>`) to keep pipelines short:

```bash
export INFRA_LENS_SPEC=infra-lens/examples/acme-saas.json
alias il="node infra-lens/bin/infra-lens.mjs"

# Filter findings into jq
il findings --sev critical --ndjson | jq -r '"\(.id)\t\(.file)\t\(.title)"'

# Auto-layout and failure reachability
il layout --force --out layout.json
il blast-radius --env recommended --node db --json
il path --env staging --from browser --to db --max-hops 3

# Capacity and monthly cost math
il capacity --maxInstances 2 --apiPool 5 --tier standard
il cost --scenario pilot

# C4 L3 internals, flow steps, and Mermaid export
il internals --env recommended --node api
il flow --flow web --tsv
il export-mermaid --all --out diagrams.md

# Environment diff and Jira/Linear CSV export
il diff --fromEnv staging --toEnv recommended --out diff.json
il tickets --format jira-csv --out tickets.csv
```

Run `node infra-lens/bin/infra-lens.mjs help` for all commands and options.

## MCP and `mcpfs`

Run `infra-lens mcp --spec snapshot.json` to [review a snapshot offline](infra-lens/README.md#review-a-snapshot-offline). The server defaults to read-only even for older specs. If a trusted client needs to scan a local repository or compare saved scans, start the server with `--allow-repository`.

`infra-lens mcp` runs a local stdio JSON-RPC 2.0 server exposing **19 tools by default** (21 with `--allow-repository`), **`12 + 2N + V` virtual resources** (`summary.md`, `findings.ndjson`, `tickets-jira.csv`, `topology-<env>.json`, `diagram-<env>.mmd`, `internals-<viewId>.json`, plus `coverage.json` on scanned specs), and 2 prompts. See the [MCP scope decision](docs/mcp-scope.md) for what stays in the server versus the client.

### Client config

Add to Claude Code, Cursor, Codex, or Antigravity:

```json
{
  "mcpServers": {
    "infra-lens": {
      "command": "node",
      "args": [
        "/abs/path/to/infra-lens/bin/infra-lens.mjs",
        "mcp",
        "--spec",
        "/abs/path/to/infra-spec.json"
      ]
    }
  }
}
```

### Mount as files (`openai/mcpfs` or `materialize`)

```bash
# FUSE mount on Linux / macOS
mcpfs-fusefs /mnt/infra-lens \
  --uri 'stdio://node?args=/abs/path/to/infra-lens/bin/infra-lens.mjs,mcp,--spec,/abs/path/to/infra-spec.json'
grep -rn "KMS\|GDPR" /mnt/infra-lens/resources/

# Static directory layout on Windows / macOS / Linux (no FUSE required)
node infra-lens/bin/infra-lens.mjs materialize --spec infra-lens/examples/acme-saas.json --out infra-lens/.mcpfs
```

<details>
<summary>MCP tools and repository access</summary>

| Tool | Purpose |
| :--- | :--- |
| `infra_nodes` | List environment nodes with status, stack, files, and notes |
| `infra_findings` | Filter findings by severity, repo, category, or `nodeId` |
| `infra_why_finding` | Explain one `findingId` using the saved rule, location or search scope, optional source excerpt and scan metadata |
| `infra_capacity` | Run capacity math (`connection-pool`, `serverless-concurrency`, `k8s-replicas`) |
| `infra_cost` | Estimate monthly cost by scenario or tier |
| `infra_scale` | Read stateless/stateful matrix, scaling stages, and chaos tests |
| `infra_clouds` | Compare cloud and self-hosted options, including scale-to-zero notes |
| `infra_iam` | Read ILB verdict, environment separation, and service accounts |
| `infra_compliance` | Read GDPR/data-protection scorecard, DSAR gaps, and contracts |
| `infra_search` | Full-text search across the spec |
| `infra_diff` | Diff two environments (including L3 internals) or two child views |
| `get_service_internals` | Inspect a drillable service's L3/L4 components and boundaries |
| `get_flow_walkthrough` | Return ordered flow steps across L2 and L3 views |
| `infra_tickets` | Export tickets as JSON, Jira CSV, Linear CSV, or Markdown |
| `infra_self_hosted` | Read self-hosted playbook and cloud graduation triggers |
| `infra_scan_repo` | Scan a local repository into a starter spec. Requires `--allow-repository` |
| `infra_layout` | Auto-layout nodes, zones, and orthogonal edges |
| [`infra_blast_radius`](infra-lens/README.md#trace-impact-with-evidence) | Trace one node through a view with citations, explicit inferences, contacts, findings and gaps in observed dependencies |
| [`infra_path`](infra-lens/README.md#find-a-directed-path) | Find a shortest directed path in one view, with evidence for every hop, alternatives and explicit search limits |
| `infra_export_mermaid` | Export an environment, child view, or all views as Mermaid |
| `infra_changes` | Diff two persisted scan graphs over time. Requires `--allow-repository` |

</details>

## PR Diff Action

Use `.github/actions/infra-diff` to post a sticky PR comment and job summary covering topology deltas, rolling-deploy capacity overflow checks, monthly cost delta, and new critical findings:

```yaml
name: Infra Architecture PR Diff

on:
  pull_request:
    paths: ["infra-spec.json"]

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

      - name: Extract base spec
        run: git show "origin/${{ github.base_ref }}:infra-spec.json" > /tmp/base-infra-spec.json || cp infra-spec.json /tmp/base-infra-spec.json

      - uses: th3nolo/infra-lens/.github/actions/infra-diff@main
        with:
          base-spec: /tmp/base-infra-spec.json
          head-spec: infra-spec.json
          fail-on-overflow: "true"
          fail-on-critical: "false"
          post-comment: "true"
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

> **Single-spec mode:** omit `base-spec` and set `from-env` and `to-env` to diff two environments inside the same file.

## Architecture

One pure JavaScript core (`src/core.mjs` + `src/layout.mjs`) powers the HTML Studio, CLI, PR action, and MCP server so calculations stay identical everywhere.

```mermaid
flowchart LR
    Repo["Local Repo"] --> Scan["scan + layout"] --> Spec[("infra-spec.json")] --> Core["src/core.mjs + layout.mjs"]
    Core --> Studio["Offline Studio (.html)"]
    Core --> Action["PR Diff Action & Reports"]
    Core --> Cli["UNIX CLI"]
    Core --> Mcp["Stdio MCP / mcpfs"]
```

### Process and concurrency model

`infra-lens mcp` handles one request at a time per process. It checks the spec's file identity, size and timestamps and reloads the JSON when they change. In read-only mode, requests that need the spec fail if the current file is unreadable. With `--allow-repository`, `infra_why_finding`, `infra_blast_radius` and `infra_path` also require the current file. For concurrent clients, run one MCP process per client against the same read-only spec.

```mermaid
flowchart TB
    Spec[("infra-spec.json\n(read-only, reloaded on change)")]

    subgraph P1["MCP Process 1 (Client A)"]
      R1["stdin readline"] --> D1["sync dispatchTool()"] --> O1["stdout JSON-RPC"]
    end

    subgraph P2["MCP Process 2 (Client B)"]
      R2["stdin readline"] --> D2["sync dispatchTool()"] --> O2["stdout JSON-RPC"]
    end

    subgraph P3["CLI / CI Process"]
      C3["one-shot execution"]
    end

    Spec -.->|"reload on change"| D1
    Spec -.->|"reload on change"| D2
    Spec -.->|"readFileSync()"| C3
```

## How It Fits With Other Tools

| If you need… | Use | What `infra-lens` does instead |
| :--- | :--- | :--- |
| Org-wide multi-team C4 catalogs | **LikeC4**, **Structurizr**, **IcePanel** | Single-repo JSON spec rendered to one offline HTML file |
| Hand-authored diagrams in docs | **Mermaid**, **D2** | Exports valid Mermaid (`export-mermaid`) from the same queryable spec |
| Exact SKU pricing from Terraform plans | **Infracost** | Lightweight user-defined scenario formulas alongside topology diffs |
| Cloud provisioning or live state diagrams | **Terraform**, **Pulumi**, **Cloudcraft** | Offline static scan, graph hop reachability, and PR diff checks |

## Agent Skills & Repository Layout

Two reusable skills ship under [`.agents/skills/`](.agents/skills) for Antigravity, Claude Code, Codex, and Cursor:

- **[`infra-lens-onboarding`](.agents/skills/infra-lens-onboarding/SKILL.md)** — workflow, schema guide, CLI/MCP usage, and `validate-spec.mjs --strict`
- **[`infra-audit-blueprint`](.agents/skills/infra-audit-blueprint/SKILL.md)** — 6-pillar SRE audit checklist parameterized by architecture type

<details>
<summary>Repository layout</summary>

```text
.
├── package.json                       # Root npx package (v2.3.0)
├── .agents/skills/                    # Reusable AI audit & onboarding skills
├── .github/
│   ├── actions/infra-diff/            # PR Architecture Diff GitHub Action
│   └── workflows/                     # CI and GitHub Pages workflows
├── assets/                            # Logo and Studio screenshots
├── docs/mcp-scope.md                  # MCP scope decision record
├── scripts/oss-regression/            # Pinned open-source projects and expected decisions
├── scripts/verify-coverage.mjs        # Scan coverage verification script
└── infra-lens/
    ├── bin/infra-lens.mjs             # CLI and stdio MCP entrypoint
    ├── src/                           # Core, layout, scanner, native build/check, MCP & UI
    ├── test/                          # Scanner, coverage, profile, and studio scale tests
    └── examples/acme-saas.json        # Example spec (passes --strict)
```

</details>

## Acknowledgments

Thanks to **Paola** and **[@semantic-debt](https://github.com/semantic-debt)** for the feedback in [#1](https://github.com/th3nolo/infra-lens/issues/1), [#2](https://github.com/th3nolo/infra-lens/pull/2), [#3](https://github.com/th3nolo/infra-lens/issues/3)–[#6](https://github.com/th3nolo/infra-lens/issues/6), and [#7](https://github.com/th3nolo/infra-lens/issues/7)–[#11](https://github.com/th3nolo/infra-lens/issues/11) that shaped the scope table, concurrency docs, Mermaid export, repo-kind rule gating, manifest discovery, structured evidence, and scan diffing.

## License

[MIT](LICENSE) © 2026 Manuel Parra
