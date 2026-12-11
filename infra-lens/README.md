# `infra-lens` (v2.1)

Project-agnostic, cloud-agnostic, zero-dependency infrastructure exploration & audit toolkit built with the **Single-Core / MCP + UNIX-CLI-First** pattern:
- **Build once** in [`src/core.mjs`](src/core.mjs) + [`src/engine.mjs`](src/engine.mjs) with polymorphic capacity/cost models and unrestricted dynamic MCP tool schemas.
- **Consume like a normal console tool** (`--tsv`, `--ndjson`, `--json`, camelCase MCP flags, `--input-json`, or `--stdin`) piped into `grep`, `ripgrep`, `jq`, or PowerShell `Select-String`.
- **Run as a local stdio MCP server** (`infra-lens mcp`) for Antigravity, Claude Code, Codex, Cursor, or [`github.com/openai/mcpfs`](https://github.com/openai/mcpfs).
- **Generate a 100% offline standalone visual Infra Studio HTML** (`infra-lens build-ui` — zero external CDN scripts, Obsidian/Zinc dark & Architectural Paper light cores, English & Spanish i18n, C4 L2→L3 drill-down with dashed `EXT` boundary context, numbered step-by-step flow playback, SVG zoom/pan, recursive Compare A ⇄ B internal diff, ADR Diff & Jira/Linear CSV export) + complete Markdown report (`infra-lens export-md`).

---

## Quickstart on Any Project

```bash
# 1. Auto-scan any repository (Node/TS, Python, Go, .NET, Java, Rust, Terraform, CDK, SAM, Bicep, Pulumi, Helm/K8s, Docker, CI)
node bin/infra-lens.mjs scan /path/to/repo --name "MyProject" --org "MyOrg" --out specs/my-project.json

# 2. Validate strictly (geometry, non-crossing edges, standalone HTML, engine math, MCP resources)
node ../.agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs specs/my-project.json --strict

# 3. Build 100% offline standalone visual Infra Studio HTML
node bin/infra-lens.mjs build-ui --spec specs/my-project.json --out dist/my-project-studio.html

# 4. Export full Markdown report
node bin/infra-lens.mjs export-md --spec specs/my-project.json --out dist/my-project-infra.md
```

## UNIX CLI Queries (Grep / jq / Select-String Ready)

Pass `--spec <path>`, set `INFRA_LENS_SPEC`, or place `./infra-spec.json` in your working directory (try any command with `examples/acme-saas.json`):

```bash
# Findings as NDJSON or TSV
node bin/infra-lens.mjs findings --spec examples/acme-saas.json --sev critical --ndjson
node bin/infra-lens.mjs search gdpr --spec examples/acme-saas.json --tsv

# Polymorphic capacity & cost simulation (supports both kebab-case CLI flags & camelCase MCP args)
node bin/infra-lens.mjs capacity --spec examples/acme-saas.json --maxInstances 2 --apiPool 5 --workerPool 5 --jobPool 2 --tier standard
node bin/infra-lens.mjs cost --spec examples/acme-saas.json --scenario pilot

# C4 Level 3 service internals & numbered flow walkthroughs
node bin/infra-lens.mjs internals --spec examples/acme-saas.json --env recommended --node api
node bin/infra-lens.mjs flow --spec examples/acme-saas.json --flow web

# Environment or L3 internal diff (agent-ready ADR update payload) & Jira/Linear CSV ticket export
node bin/infra-lens.mjs diff --spec examples/acme-saas.json --fromEnv staging --toEnv recommended --out diff.json
node bin/infra-lens.mjs diff --spec examples/acme-saas.json --fromView staging-api --toView recommended-api
node bin/infra-lens.mjs tickets --spec examples/acme-saas.json --format jira-csv --out tickets.csv

# Inspect IAM, Multi-Cloud, Compliance, Scaling, or Self-Hosted Playbook
node bin/infra-lens.mjs iam --spec examples/acme-saas.json --json
node bin/infra-lens.mjs compliance --spec examples/acme-saas.json --area dsar
```

## Run with `openai/mcpfs` (Linux/macOS FUSE) or Cross-Platform `materialize`

`infra-lens mcp` implements MCP `tools/list` (**15 tools**), `tools/call`, `resources/list`, `resources/read` (**12 base resources + 1 per environment + 1 per L3 view**), and `prompts/list` / `prompts/get` over stdio JSON-RPC 2.0:

```bash
# Mount live MCP resources/ + executable tools/ via openai/mcpfs (FUSE)
mcpfs-fusefs /mnt/infra-lens \
  --uri 'stdio://node?args=/abs/path/to/infra-lens/bin/infra-lens.mjs,mcp,--spec,/abs/path/to/infra-spec.json'
ls /mnt/infra-lens/resources
grep -rn "KMS" /mnt/infra-lens/resources/
```

On Windows (without FUSE) or any OS, materialize the exact same directory layout (`resources/` + portable self-documented `tools/*.sh` & `*.ps1`) on disk:

```powershell
node bin/infra-lens.mjs materialize --spec examples/acme-saas.json --out .mcpfs
Select-String -Path .mcpfs/resources/* -Pattern "KMS|GDPR|WAF"
```

## Run as a Local MCP Server (stdio JSON-RPC 2.0)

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

All **15 exposed MCP tools**: `infra_nodes`, `infra_findings`, `infra_capacity`, `infra_cost`, `infra_scale`, `infra_clouds`, `infra_iam`, `infra_compliance`, `infra_search`, `infra_diff`, `infra_tickets`, `infra_self_hosted`, `infra_scan_repo`, `get_service_internals`, `get_flow_walkthrough`.
