---
name: infra-lens-onboarding
description: >-
  Main onboarding and orchestration skill for Infra Studio and the
  infra-lens toolkit. Use when starting an infrastructure audit on
  any repository, onboarding a teammate or AI model to the visual Infra Studio,
  generating a portable infra-spec JSON, running UNIX CLI/grep queries, mounting
  via openai/mcpfs or local stdio MCP, or validating a project spec before
  rendering the visual explorer and Markdown report.
---

# Infra Lens — Onboarding & Orchestration Guide (v2.3)

`infra-lens` is a **project-agnostic, cloud-agnostic, model-agnostic, zero-dependency** infrastructure auditing and visualization toolkit. It turns any repository (serverless FaaS, modular monolith, Kubernetes microservices, or multi-repo full-stack system) into four synchronized outputs from **one canonical `infra-spec.json`**:

1. **100% Offline Standalone Visual Infra Studio (`.html`)** — Zero external CDN scripts, built-in **Dark / Light** theme, English & Spanish i18n (`locale: "en" | "es"`), 6-tab visual explorer (Zoom/Pan Topology Map with **C4 L2→L3/L4 Service Internals Drill-Down**, dashed `EXT` external boundary context nodes, **Numbered Step-by-Step Flow Playback**, **Interactive Blast-Radius Failure Simulation**, **Offline SVG & 2× PNG Export**, Single + **Recursive Flip A ⇄ B / Stacked / Side-by-Side Compare**, Polymorphic Capacity & Cost Simulators sharing the exact engine as CLI/MCP, Multi-Cloud / Scale-to-0 / Self-Hosted Playbook, IAM/ILB & Risk Matrix with **Jira/Linear CSV & ADR Diff Export**, Privacy/Contracts, Full GFM Markdown + CLI/MCP).
2. **Structured Markdown Report (`.md`)** — Executive-ready, locale-aware report generated directly from the spec, including C4 Level 3 Service Internals and Numbered Flow Walkthroughs when present.
3. **UNIX-First Console CLI (`infra-lens`)** — Outputs `--ndjson`, `--tsv`, `--json`, `export-mermaid` (plain-text Mermaid flowchart diagrams readable directly by models & agents), `layout` (deterministic zero-dependency auto-layout & Liang-Barsky orthogonal edge router), `blast-radius` (single-node failure propagation), `path` (directed routes), `why` (snapshot evidence), `internals`, `flow`, `diff` (both environment diffs and L3 view diffs via `--fromView`/`--toView`), `export-env`, `tickets` (Jira/Linear CSV/MD), and `self-hosted` for piping into `grep`, `ripgrep`, `jq`, `awk`, or PowerShell `Select-String`. Accepts both kebab-case CLI flags, exact camelCase MCP `inputSchema` flags, and piped JSON on `stdin`.
4. **Local MCP Server & `openai/mcpfs` Virtual Filesystem** — Exposes **19 snapshot tools** by default (21 with `--allow-repository`), including `infra_why_finding`, `infra_export_mermaid`, `infra_layout`, `infra_blast_radius`, `infra_path`, `get_service_internals`, and `get_flow_walkthrough`, plus **`12 + 2N + V` virtual resources** (`11` base + `infra://flows` + `N` topology JSON + `N` Mermaid `.mmd` diagrams + `V` child `views` under `infra://internals/<viewId>`), and **2 dynamic prompts** over stdio JSON-RPC 2.0 (single-process synchronous `readline` loop handling one request at a time), plus cross-platform `materialize` for Windows/macOS/Linux without FUSE.

---

## Companion Skill

- For **domain-by-domain engineering audit instructions** parameterized by architecture archetype (Self-Hosted→Cloud, Serverless FaaS, Managed Containers/SQL, Kubernetes Microservices, Internal/No-PII vs B2B/GDPR), activate:
  - **[`infra-audit-blueprint`](../infra-audit-blueprint/SKILL.md)**

---

## End-to-End Onboarding Workflow (Any Project)

Follow these 6 steps whenever you are asked to analyze or document the infrastructure of any project:

### Step 1: Bootstrap a Starter Spec via Polyglot Auto-Scanner
Run the repository scanner against the target repository (or parent workspace folder):

```bash
node infra-lens/bin/infra-lens.mjs scan <target-repo-path> --name "<ProjectName>" --org "<OrgName>" --out infra-lens/specs/<project-id>.json
```

The scanner emits `schemaVersion: "2.3.0"` and `specVersion: "2.3"`. Its `detected` environment describes the repository. It does not determine the deployed topology, a capacity tier, monthly spend, provider terms or compliance. Read `project.coverage` for analyzed files and exclusions. The scanner records repository observations, per-entry control evidence, image coverage, stable observation references and build identity. Save the raw input separately. Preserve its findings, rules, coverage and supporting evidence through enrichment.

### Step 2: Deep-Dive Audit Using `infra-audit-blueprint`
Start with the intended use and deployment. Select relevant domains from the [audit blueprint](../infra-audit-blueprint/SKILL.md). The six tabs below describe available features. A review may cover a single decision. Use `reviewScope.role` and `reviewScope.sections` for a focused assessment. Record evidence for each assessed section, even for `findings: []`. Give a reason for each explicit `unknown` or `inapplicable` decision. Omit the corresponding data. Preserve a scanner’s detected topology and evidence. See the [library](../../../infra-lens/examples/library-review.json) and [batch](../../../infra-lens/examples/batch-review.json) examples.
1. Topologies appropriate to the project's archetype (e.g. `current` / `planned` / `recommended`, plus `current_hardened` when starting on VPS/Coolify/bare-metal), optional **C4 Level 3/4 `views`** linked via `childViewId` (with dashed `external: true` boundary nodes), **numbered `flowSteps`** spanning L2→L3, and `decisionRationale[]`. You may omit node `x/y/w/h` and edge `pts/lx/ly` during authoring and run `node infra-lens/bin/infra-lens.mjs layout --spec infra-lens/specs/<project-id>.json --out infra-lens/specs/<project-id>.json` (or `--force` to recompute) to generate clean orthogonal Liang-Barsky obstacle-free coordinates automatically.
2. Polymorphic `capacityModel` (`connection-pool`, `serverless-concurrency`, `k8s-replicas`, or `custom`), polymorphic `costModel` (`formula` or `managed`), Stateless/Stateful matrix (`statefulness`), progressive scaling stages, and concrete capacity tests
3. Hosting options (set `reviewScope.compareProviders: true` when asked to compare distinct alternatives), scale-to-zero reasoning, and Self-Hosted / Bare-Metal Playbook (or `selfHosted.notApplicable` for cloud-only serverless/K8s projects)
4. ILB vs. External ALB decision, environment separation rules, least-privilege Service Accounts, Severity-ranked Findings (`critical`/`high`/`medium`/`low`), Checklist, and Jira/Linear work type, owner, scope and completion checks (`work`)
5. Code-verified Privacy/GDPR/DSAR/Erasure scorecard, Reprocessing vs. Erasure conflicts, Customer Eligibility, and Contractual Protection checklist (or `compliance.notApplicable` for non-PII internal pipelines)
6. Executive Markdown narrative sections, ADR Diffs (`infra-lens diff`), blast-radius checks (`infra-lens blast-radius`), and component-linked tickets (`infra-lens tickets`)

For a deployment review, use [production assessments](../../../docs/production-assessments.md) and `infra-lens assess --spec raw.json --plan plan.json --out assessed.json`. Keep operator assumptions explicit. Add or revise claims through `reviews` using `origin.ref` and independent citations, including contrary evidence. Leave unsupported checks open. Record versioned [operational guidance](../../../docs/assessment-evidence.md#operational-guidance) for commands or configuration changes. Compare supplied inputs offline and never execute repository commands to validate advice. Use `--profile all` to compare shared observations across deployments.

Consult [Spec Schema Reference (v2.3)](./references/spec-schema.md) for the exact JSON shape.

### Step 3: Validate the Spec Strictly Against Infra Studio Rules
Run the automated validator with `--strict` to verify the supplied sections, supporting evidence, referential integrity, recursive `views` geometry & `childViewId` DFS cycle checks, `flowSteps` (`viewId`/`from`/`to`) integrity, SVG bounding boxes/label collisions, Liang-Barsky segment-vs-node crossings across L2 and L3 views, offline standalone HTML compliance, engine math, and MCP resource integrity:

```bash
node .agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs infra-lens/specs/<project-id>.json --strict
```

Fix every `[ERROR]` and `[WARN]` before proceeding. A structurally valid report can have unverified source locations. When a trusted source is available, add `--verify-source --source <root>` and the matching `--revision <commit>` for a pinned scan. Use a separate named source for each operations repository.

### Step 4: Build Offline Visual Studio HTML & Markdown Report
```bash
node infra-lens/bin/infra-lens.mjs build-ui --spec infra-lens/specs/<project-id>.json --out infra-lens/dist/<project-id>-infra-studio.html
node infra-lens/bin/infra-lens.mjs export-md --spec infra-lens/specs/<project-id>.json --out infra-lens/dist/<project-id>-infra-analysis.md
```

When running inside Antigravity, also publish the generated HTML and Markdown into the conversation artifact directory using `write_file` / `edit_file` with `ArtifactMetadata` (`UserFacing: true`, `RequestFeedback: false`) so the user can inspect the interactive Studio directly in the side pane.

### Step 5: Expose for Terminal (`grep`), Local MCP, or `openai/mcpfs`
- **Cross-platform filesystem layout (Windows/macOS/Linux):**
  ```bash
  node infra-lens/bin/infra-lens.mjs materialize --spec infra-lens/specs/<project-id>.json --out infra-lens/.mcpfs
  ```
- **Linux/macOS FUSE mount via `openai/mcpfs` (`mcpfs-fusefs`) or standard MCP stdio client:** see [CLI, MCP & `openai/mcpfs` Guide](./references/cli-mcp-mcpfs-guide.md).

### Step 6: Verify Outputs
Confirm all four verification gates pass:
1. `validate-spec.mjs --strict` exits with code `0` (`Errors: 0, Warnings: 0`).
2. `build-ui` succeeds with zero external CDN `<script>` tags, embedded `:root` CSS vars, and valid JS syntax.
3. `materialize` emits `resources/` (`12 + 2N + V` files including `flows.json`, `diagram-<env>.mmd`, and `internals-<viewId>.json`) and portable `tools/` (19 tools for scans marked `readOnly`, 21 for unmarked specs, each with `.sh` and `.ps1` wrappers) and sample queries work with both CLI flags and camelCase MCP args.
4. `mcp` handshake (`initialize`, `tools/list`, `resources/list`, `prompts/list`) returns valid JSON-RPC 2.0 responses (and standard JSON-RPC errors for invalid non-tool requests).

---

## Reference Index

- [Canonical `infra-spec.json` Schema (v2.3)](./references/spec-schema.md)
- [CLI, Local MCP & `openai/mcpfs` Consumption Guide](./references/cli-mcp-mcpfs-guide.md)
- [Automated Spec & Topology Validator](./scripts/validate-spec.mjs)
- [Deep-Dive Authoring Blueprint (`infra-audit-blueprint`)](../infra-audit-blueprint/SKILL.md)
