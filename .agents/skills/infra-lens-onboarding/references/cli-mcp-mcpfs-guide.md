# CLI, Local MCP & `openai/mcpfs` Consumption Guide (v2.3)

`infra-lens` implements the **build-once, consume-everywhere** pattern: one pure core (`src/core.mjs` + `src/engine.mjs`) serves the UNIX CLI, the local stdio MCP server, `openai/mcpfs`, and the standalone offline HTML Studio identically.

## 1. Spec Resolution & UNIX Console CLI

The CLI never silently falls back to another project's spec. Resolve your spec via any of:
1. `--spec <path/to/infra-spec.json>`
2. Environment variable `INFRA_LENS_SPEC=<path>`
3. Auto-discovered `./infra-spec.json` (or `./infra-lens/infra-spec.json`) in the current working directory.

All commands accept **both** kebab-case CLI flags (`--from`, `--to`, `--inst`, `--api`) **and** exact camelCase MCP `inputSchema` keys (`--fromEnv`, `--toEnv`, `--maxInstances`, `--apiPool`), as well as JSON payloads via `--input-json '{...}'` or piped `stdin`.

```bash
# Findings filtered by severity / repo / service / node (NDJSON or TSV)
node infra-lens/bin/infra-lens.mjs findings --spec infra-spec.json --sev critical --ndjson
node infra-lens/bin/infra-lens.mjs findings --spec infra-spec.json --tsv

# Full-text search across topology, findings, IAM, clouds, compliance, and contracts
node infra-lens/bin/infra-lens.mjs search "kms" --spec infra-spec.json --tsv

# Inspect topology nodes for any environment defined in the spec
node infra-lens/bin/infra-lens.mjs nodes --spec infra-spec.json --env prod --status critical --json

# Polymorphic capacity simulator (connection-pool, serverless-concurrency, k8s-replicas, or custom)
node infra-lens/bin/infra-lens.mjs capacity --spec infra-spec.json --maxInstances 2 --apiPool 5 --workerPool 5 --jobPool 2 --tier standard
node infra-lens/bin/infra-lens.mjs capacity --spec aws-lambda.json --rps 300 --avgDurationMs 150 --burstFactor 3

# Polymorphic cost estimator (named scenario preset or explicit overrides)
node infra-lens/bin/infra-lens.mjs cost --spec infra-spec.json --scenario pilot
node infra-lens/bin/infra-lens.mjs export-md --spec infra-spec.json --scenario pilot
echo '{"scenario":"growth","wafEnabled":true}' | node infra-lens/bin/infra-lens.mjs cost --spec infra-spec.json --stdin

# Inspect C4 Level 3/4 service internals & numbered flow walkthroughs (v2.1+)
node infra-lens/bin/infra-lens.mjs internals --spec infra-spec.json --env recommended --node api --json
node infra-lens/bin/infra-lens.mjs internals --spec infra-spec.json --view recommended-api --tsv
node infra-lens/bin/infra-lens.mjs flow --spec infra-spec.json --flow web --tsv

# Deterministic zero-dependency auto-layout & Liang-Barsky orthogonal edge router (v2.2)
node infra-lens/bin/infra-lens.mjs layout --spec draft-no-coords.json --out laid-out-spec.json
node infra-lens/bin/infra-lens.mjs layout --spec infra-spec.json --env recommended --force --out infra-spec.json

# Simulate single-node failure blast radius across any L2 environment or L3 view (v2.2)
node infra-lens/bin/infra-lens.mjs blast-radius --spec infra-spec.json --env recommended --node db --json
node infra-lens/bin/infra-lens.mjs blast-radius --spec infra-spec.json --view recommended-api --node auth --tsv
node infra-lens/bin/infra-lens.mjs path --spec infra-spec.json --env staging --from browser --to db

# Export topology as plain-text Mermaid flowchart (L2 env, L3 child view, or all views)
node infra-lens/bin/infra-lens.mjs export-mermaid --spec infra-spec.json --env recommended
node infra-lens/bin/infra-lens.mjs export-mermaid --spec infra-spec.json --view recommended-api --flow web
node infra-lens/bin/infra-lens.mjs export-mermaid --spec infra-spec.json --all --out diagrams.md

# Export a single environment slice OR an agent-ready ADR diff (environments OR L3 internal views)
node infra-lens/bin/infra-lens.mjs export-env --spec infra-spec.json --env recommended --out env-recommended.json
node infra-lens/bin/infra-lens.mjs diff --spec infra-spec.json --fromEnv staging --toEnv recommended --out adr-diff.json
node infra-lens/bin/infra-lens.mjs diff --spec infra-spec.json --fromView staging-api --toView recommended-api --json

# Generate actionable Jira / Linear / Markdown tickets
node infra-lens/bin/infra-lens.mjs tickets --spec infra-spec.json --owner operator --scope deployment
node infra-lens/bin/infra-lens.mjs tickets --spec infra-spec.json --work-type defect --scope upstream
node infra-lens/bin/infra-lens.mjs tickets --spec infra-spec.json --format jira-csv --out jira-tickets.csv
node infra-lens/bin/infra-lens.mjs tickets --spec infra-spec.json --fromEnv staging --toEnv recommended --format linear-csv --out linear.csv
node infra-lens/bin/infra-lens.mjs self-hosted --spec infra-spec.json

# Query specialized domains
node infra-lens/bin/infra-lens.mjs scale --spec infra-spec.json --tier small --env pilot
node infra-lens/bin/infra-lens.mjs clouds --spec infra-spec.json --cloud aws
node infra-lens/bin/infra-lens.mjs iam --spec infra-spec.json --json
node infra-lens/bin/infra-lens.mjs compliance --spec infra-spec.json --area dsar
node infra-lens/bin/infra-lens.mjs checklist --spec infra-spec.json --status pending
```

PowerShell piping example:
```powershell
node infra-lens/bin/infra-lens.mjs findings --spec infra-spec.json --ndjson | Select-String -Pattern "KMS|WAF|TTL"
```

POSIX / Linux / macOS piping example:
```bash
node infra-lens/bin/infra-lens.mjs findings --spec infra-spec.json --ndjson | jq -r 'select(.sev=="critical") | "\(.id)\t\(.file)\t\(.title)"'
```

## 2. Mounting Live with `openai/mcpfs` (Linux / macOS FUSE)

Because `infra-lens mcp` implements MCP `tools/list` (19 tools by default, 21 with `--allow-repository`), `tools/call`, `resources/list`, `resources/read` (**`12 + 2N + V` resources**: 11 base + `flows.json` + 2 per environment (`topology-*.json` & `diagram-*.mmd`) + 1 per child view), and `prompts/list` / `prompts/get` over stdio JSON-RPC 2.0, it mounts cleanly via [`github.com/openai/mcpfs`](https://github.com/openai/mcpfs) using its `mcpfs-fusefs` FUSE binary and `stdio://` URI:

```bash
# Mount live MCP server as a local UNIX filesystem via openai/mcpfs
mcpfs-fusefs /mnt/infra-lens \
  --uri 'stdio://node?args=/abs/path/to/infra-lens/bin/infra-lens.mjs,mcp,--spec,/abs/path/to/infra-spec.json'

ls /mnt/infra-lens/resources
grep -rn "Service Account\|KMS" /mnt/infra-lens/resources/
```

Exposed virtual resources per project `<id>` (`12 + 2N + V`):
1. `resources/<id>-summary.md`
2. `resources/<id>-findings.ndjson`
3. `resources/<id>-findings.tsv`
4. `resources/<id>-scaling-and-capacity.json`
5. `resources/<id>-multicloud.json`
6. `resources/<id>-iam-and-ilb.json`
7. `resources/<id>-compliance-gdpr-contracts.json`
8. `resources/<id>-checklist.json`
9. `resources/<id>-self-hosted-playbook.json`
10. `resources/<id>-tickets-jira.csv`
11. `resources/<id>-tickets-linear.csv`
12. `resources/<id>-topology-<env>.json` (one file per environment in `spec.environments`)
13. `resources/<id>-diagram-<env>.mmd` (one Mermaid flowchart file per environment in `spec.environments`)
14. `resources/flows.json` (`infra://flows` — all numbered cross-level flow walkthroughs)
15. `resources/internals-<viewId>.json` (`infra://internals/<viewId>` — one file per C4 L3/L4 view in `spec.views`)

## 3. Cross-Platform `materialize` (Windows / macOS / Linux without FUSE)

When FUSE is unavailable (e.g., native Windows), generate the exact same `resources/` + `tools/` directory on disk. Every generated `.sh` and `.ps1` wrapper includes the tool's full `inputSchema` documentation in its header comments and accepts exact camelCase MCP flags or piped JSON on `stdin`:

```powershell
node infra-lens/bin/infra-lens.mjs materialize --spec infra-spec.json --out infra-lens/.mcpfs
Select-String -Path infra-lens/.mcpfs/resources/* -Pattern "KMS|GDPR|SPOF"
.\infra-lens\.mcpfs\tools\infra_capacity.ps1 --maxInstances 2 --apiPool 5
```

## 4. Standard Local MCP Client Config (Antigravity, Claude Code, Codex, Cursor)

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

### Execution Model & Scaling

The server handles one request at a time per process. It checks the spec’s file identity, size and timestamps and reloads the JSON when any of them change. In read-only mode, requests that need the spec fail if the current file is unreadable. With `--allow-repository`, `infra_why_finding`, `infra_blast_radius` and `infra_path` also require the current file.

The host defaults to read-only, including for older specs. Use `--allow-repository` only for trusted local clients that need `infra_scan_repo` or `infra_changes`. See [offline snapshot review](../../../../infra-lens/README.md#review-a-snapshot-offline) for verification and sharing.

The full set of 21 tools with repository access includes
`infra_nodes`, `infra_findings`, `infra_why_finding`, `infra_changes`, `infra_capacity`, `infra_cost`, `infra_scale`, `infra_clouds`, `infra_iam`, `infra_compliance`, `infra_search`, `infra_diff` (supports both `fromEnv`/`toEnv` and L3 `fromView`/`toView`), `infra_tickets`, `infra_self_hosted`, `infra_scan_repo`, `infra_layout` (deterministic auto-layout + Liang-Barsky orthogonal router), `infra_blast_radius` (failure-propagation simulator), `infra_path` (shortest directed route), `infra_export_mermaid` (Mermaid flowchart export for L2/L3/all views), `get_service_internals`, `get_flow_walkthrough`.

Use `infra_why_finding` with `{"findingId":"S1"}` or `infra-lens why S1 --spec snapshot.json`. The answer uses only the loaded snapshot. To store verbatim source text in a report, explicitly use `--include-excerpts` at scan time. See the [explanation guide](../../../../infra-lens/README.md#explain-a-finding).

Use `infra_blast_radius` with `{"nodeId":"db","env":"recommended"}`. Follow `via` toward the origin. Keep inferred hops and `notVerified` nodes explicit when summarizing results. See [impact evidence](../../../../infra-lens/README.md#trace-impact-with-evidence).

Use `infra_path` with `{"env":"staging","from":"browser","to":"db"}`. Keep `inferred` and `reason` when quoting a route. Only `disconnected` means the search exhausted the selected graph. Check for different views, incomplete data and search limits before reporting a missing path. See [directed paths](../../../../infra-lens/README.md#find-a-directed-path).
