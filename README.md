# Infra Lens & Audit Skills (`v2.0`)

A **project-agnostic, cloud-agnostic, zero-dependency** infrastructure auditing toolkit and AI agent skill suite. Turn any repository (Serverless FaaS, Managed Containers, Kubernetes Microservices, or Self-Hosted VPS/Bare-Metal) into four synchronized artifacts from **one canonical `infra-spec.json`**:

1. **100% Offline Standalone Visual Infra Studio (`.html`)** — Zero external CDN scripts, embedded dark theme (`:root`), English & Spanish i18n, interactive Zoom/Pan Topology Map with **Flip A ⇄ B / Stacked / Side-by-Side Compare**, polymorphic Capacity & Cost simulators, Multi-Cloud & Self-Hosted Playbook, IAM/ILB & Risk Matrix with **Jira/Linear CSV & ADR Diff Export**, Privacy/Contracts, and rendered GFM Markdown.
2. **Structured Markdown Report (`.md`)** — Executive-ready, locale-aware report generated from the exact same core engine.
3. **UNIX-First Console CLI (`infra-lens`)** — `--tsv`, `--ndjson`, `--json`, camelCase MCP flag parity, `--stdin` JSON support, `diff`, `tickets`, `scan`, and `materialize`.
4. **Local Stdio MCP Server & `openai/mcpfs` Virtual Filesystem** — 13 MCP tools (with dynamic `costModel.dimensions` schemas), `11 + N` virtual resources, and 2 dynamic prompts over JSON-RPC 2.0.

---

## Repository Structure

```text
.
├── .agents/skills/
│   ├── infra-lens-onboarding/       # Orchestration skill, v2 schema, CLI/mcpfs guide & strict validator
│   └── infra-audit-blueprint/       # 6-pillar deep-dive engineering audit runbook (archetype-driven)
└── infra-lens/                      # Zero-dependency Node.js (>=20) toolkit
    ├── bin/infra-lens.mjs           # UNIX CLI + MCP entrypoint
    ├── src/core.mjs                 # Pure browser+Node engine (Single Source of Truth)
    ├── src/engine.mjs               # Node loader + dynamic MCP TOOL_DEFINITIONS
    ├── src/mcp-server.mjs           # Local stdio JSON-RPC 2.0 MCP server
    ├── src/scanner.mjs              # Polyglot repo auto-scanner (Node/Py/Go/.NET/Java/Rust + IaC)
    ├── src/ui-template.mjs          # 100% offline standalone HTML Studio generator
    └── examples/acme-saas.json      # Synthetic example spec (passes --strict with 0 errors/warnings)
```

---

## Quickstart (Try with the Included Synthetic Example)

```bash
# 1. Validate the synthetic example strictly
node .agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs infra-lens/examples/acme-saas.json --strict

# 2. Build the 100% offline standalone visual Studio HTML
node infra-lens/bin/infra-lens.mjs build-ui --spec infra-lens/examples/acme-saas.json --out infra-lens/dist/acme-saas-studio.html

# 3. Export the structured Markdown report
node infra-lens/bin/infra-lens.mjs export-md --spec infra-lens/examples/acme-saas.json --out infra-lens/dist/acme-saas-infra.md

# 4. Scan any of your own repositories into a starter spec
node infra-lens/bin/infra-lens.mjs scan /path/to/your-repo --name "MyProject" --org "MyOrg" --out infra-lens/specs/my-project.json
```

> **Security Note:** Private project specs (`infra-lens/specs/`), generated HTML/MD reports (`infra-lens/dist/`), and materialized VFS folders (`infra-lens/.mcpfs/`) are gitignored by default so confidential architecture audits are never accidentally committed to the toolkit repository.

---

## Using the Agent Skills

Copy or link `.agents/skills/infra-lens-onboarding` and `.agents/skills/infra-audit-blueprint` into any AI coding agent workspace (Antigravity, Claude Code, Codex, Cursor). See [infra-lens/README.md](./infra-lens/README.md) for full CLI, MCP, and `openai/mcpfs` documentation.
