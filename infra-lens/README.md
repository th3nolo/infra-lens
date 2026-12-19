# `infra-lens` (v2.3)

Project-agnostic, cloud-agnostic, zero-dependency infrastructure exploration & audit toolkit built with the **Single-Core / MCP + UNIX-CLI-First** pattern:
- **Build once** in [`src/core.mjs`](src/core.mjs) + [`src/layout.mjs`](src/layout.mjs) + [`src/engine.mjs`](src/engine.mjs) with polymorphic capacity/cost models, failure blast-radius simulation, deterministic orthogonal auto-layout, and unrestricted dynamic MCP tool schemas.
- **Run zero-clone via `npx`** (`npx github:th3nolo/infra-lens <command>`) or locally with Node.js >= 20 and **0 npm dependencies**.
- **Consume like a normal console tool** (`--tsv`, `--ndjson`, `--json`, camelCase MCP flags, `--input-json`, or `--stdin`) piped into `grep`, `ripgrep`, `jq`, or PowerShell `Select-String`.
- **Run as a local stdio MCP server** (`infra-lens mcp`) for Antigravity, Claude Code, Codex, Cursor, or [`github.com/openai/mcpfs`](https://github.com/openai/mcpfs).
- **Generate a 100% offline standalone visual Infra Studio HTML** (`infra-lens build-ui` — zero external CDN scripts, Obsidian/Zinc dark & Architectural Paper light cores, English & Spanish i18n, **Export Clean SVG & 2× PNG**, **Interactive Blast-Radius Mode** (`B` / `#blast=<node>`), C4 L2→L3 drill-down with dashed `EXT` boundary context, numbered step-by-step flow playback, SVG zoom/pan, recursive Compare A ⇄ B internal diff, ADR Diff & Jira/Linear CSV export) + complete Markdown report (`infra-lens export-md`). [Try Live Studio on GitHub Pages →](https://th3nolo.github.io/infra-lens/)

---

## Quickstart on Any Project

```bash
# Zero-clone via npx (Node >= 20, zero dependencies):
npx github:th3nolo/infra-lens scan /path/to/repo --name "MyProject" --org "MyOrg" --out infra-spec.json
npx github:th3nolo/infra-lens layout --spec infra-spec.json --force --out infra-spec.json
npx github:th3nolo/infra-lens build-ui --spec infra-spec.json --out infra-studio.html

# Or from a local clone inside infra-lens/:
# 1. Scan a repository and save its coverage and evidence
node bin/infra-lens.mjs scan /path/to/repo --name "MyProject" --org "MyOrg" --out specs/my-project.json

# 2. Auto-layout coordinate-less specs with zero edge crossings
node bin/infra-lens.mjs layout --spec specs/my-project.json --force --out specs/my-project.json

# 3. Validate strictly (geometry, non-crossing edges, standalone HTML, engine math, MCP resources)
node ../.agents/skills/infra-lens-onboarding/scripts/validate-spec.mjs specs/my-project.json --strict

# 4. Build 100% offline standalone visual Infra Studio HTML & Markdown report
node bin/infra-lens.mjs build-ui --spec specs/my-project.json --out dist/my-project-studio.html
node bin/infra-lens.mjs export-md --spec specs/my-project.json --out dist/my-project-infra.md
```

## Reading a scan

`project.coverage.total` counts the paths found under the scan root. Each appears once in `analyzed` or in `skipped` with a reason. The scanner has no depth, source-count or YAML-count limit. With `--include-dependencies`, `capsApplied` records [dependency evidence omitted by size limits](../docs/dependency-evidence.md#dependency-coverage). It lists files inside ignored directories such as `.git` and `node_modules` without reading their contents. It skips links, binary files, special files and unsupported formats. If a directory cannot be listed, its entry records the failure and the total covers only known paths. Review path names before sharing a spec.

Names such as `target` and `build` can also identify source directories. When the scan root has a Git index, the scanner uses `git ls-files` to distinguish tracked inputs from generated output. A build file can also identify a specific native input. Without an index, the scanner looks for literal references, local build files and nested Kbuild or Kconfig trees. It skips common CMake and Cargo output trees. This fallback is a heuristic. Check the skip reasons when scanning a source archive.

`vendored.trees` records each outermost `vendor/`, `third_party/` or `third-party/` directory and embedded directories with both `CMakeLists.txt` and a COPYING or LICENSE file. This ownership heuristic excludes the scan root. Check the listed paths, basis and markers if an in-house component carries a separate license. A nested tree belongs to the nearest enclosing Go package when available. Native inputs directly under `vendor/` may still appear in the build graph when tracked or supported by build evidence. The LLVM workspace keeps its core and explicitly declared sibling projects in product coverage when their named license grant matches the root. A runtime must appear in both LLVM runtime lists with a literal adjacent-source mapping; additional notices such as libc++’s legacy licenses do not override its named LLVM grant. A matching license alone does not promote a sibling, and explicit vendor directories still take precedence. This is source attribution, not a CMake configuration or proof that the runtime was built.

By default, the scanner inventories these trees and skips native checks inside them. `scan --include-vendored` or `includeVendored: true` on `infra_scan_repo` puts native prompts in `vendored.findings` with separate `V` identifiers. They stay outside the product list and checklist. Use `why V1 --spec snapshot.json` to inspect an individual upstream prompt. The scanner omits excerpts for these prompts.

`project.languageStatsAll` counts every analyzed source by language. Its total excludes build files, manifests and configuration files without a source extension. Compare it to the source paths in `project.coverage.analyzed`.

`project.languageStats` supplies the stack. A language normally needs at least 1% of that set. A cgo import together with local C sources also puts C in the stack. `project.languageStatsScope` usually reads `product`. When a repository has no product sources, top-level scripts can supply the stack if the repository has a root manifest or the scripts are its only sources. The scope then reads `scripts`. Tests and tooling cannot establish a service or a configured control.

`project.languageStatsExcluded` counts analyzed sources outside the selected set. `project.coverage.scriptExclusions` records individual JS/TS asset exclusions when present. The scanner recognizes test data, Go test helpers, simple Go embed directives, vendored directories and versioned upstream banners. It treats a `.min.js` file, a JavaScript line over 500 characters or a mean over 200 characters as a minification signal. Check the recorded reasons when a project contains long generated lines.

Helper packages in `util/` and `utils/` at project roots remain in `project.repos` with `tooling: true`. Their dependencies cannot establish a production service or queue. Explicit workspace membership and native build references can identify product inputs in those directories. A root manifest can classify the repository. A nested manifest must cover at least 10% of the product sources. Smaller packages can still appear in the diagram. If there is no qualifying signal or leading language, the kind is `unknown`.

The `os-kernel` kind requires a root Makefile with numeric `VERSION`, `PATCHLEVEL` and `SUBLEVEL` plus a root Kbuild or Kconfig, or sources in all three directories `arch/`, `kernel/` and `include/linux/`. A Kconfig subtree can remain `unknown` on its own. The kernel kind skips service rules. The CLI and MCP scanner also accept an explicit kind override.

For native builds, each source directory is a module. A build-only directory needs a declaration or reference. Edges record the rule, target and physical `file:line`. An `assignment` edge preserves the name of an object or source list. A `component` edge links an object group such as `disk-y` to its members. References to `disk.o` carry the group's declaration lines in `definitions`. A loop means the reference stays inside a module. Check `evidence.unresolvedBuildReferences` for literal targets the scanner could not link. It does not evaluate conditions, expand arbitrary variables or execute recipes. Native call findings are local review prompts. The scanner cannot prove reachability, allocation safety or buffer sizes across functions.

Literal includes can pull in fragments such as `modules/manifest.mk`, `rules.make` and `Kconfig.debug`. They must be regular files in the inventory. The scanner reads each fragment once, even if two fragments include each other. Object lists retain their variable names even when they use project-specific names such as `CORE_O`. For one direct `$(srctree)/...` include, an unconditional literal `?=` prefix in that fragment can link an object to a unique local source relative to the including directory. These edges are labeled `declared-default` and cite the object token, include and prefix declaration. They do not prove the build selected that default.

Studio opens a directory overview when a scanned native or Go graph exceeds 16 nodes, 40 edges or 8 loops. The center card represents the selected directory or module. Browse eight entries at a time, search by path, or use the breadcrumb to return to a parent. Arrow counts group references by direction. The lists below the diagram expose individual references, source paths and declarations. Blast radius uses the original graph endpoints. The JSON spec retains the complete graph.

Go has one inventory record per product directory declaring a package. `project.repos[].go` records its name, module, import path when known, role and source citation. The nearest `go.mod` supplies the module prefix. `evidence.go.imports` keeps one directed edge per pair of packages and every matching `sites[]` file and line. Ambiguous or unmatched imports remain unresolved. The scanner reads declarations without executing Go, evaluating build tags or resolving replacements. For mixed declarations in one directory it uses the most frequent package name.

Modules with more than 40 packages group related paths by their first segment in L2. Open the package count on a group for its L3 nodes and internal imports. `evidence.go.packageCount` and `visible` give the full and displayed counts. Roles follow a `package main` declaration, a handler registration, or a storage package name or import. The default is a library package. The names `cmd` and `internal` alone assign no application role.

`evidence.files` lists the paths behind deployment, infrastructure, datastore, server and CI signals. For non-Go services, directory-based source groups require a server signal in source. A directory name cannot establish a runtime call sequence. For a single root Dockerfile, an owned workflow can reference a Go helper that contains an image build without establishing which subcommand runs. In that case `evidence.ciImageBuild.status` can be `indirect-unverified`. The report cites the workflow and the command. Explicit unresolved workflow steps and independent image targets retain their own build reviews. Missing capacity and cost models return `NOT_ASSESSED` for scans. The example spec still provides explicit models.

`evidence.controls` distinguishes configured uses of observability, key management and rate limiting from declarations and missing evidence. A recognized call or resource records its file, line, column and a short matching expression. `Detected` means the scanner found configuration in source. It cannot verify live operation. `Declared only` indicates an import, dependency or local declaration. `Not detected` can also mean the scanner missed an unfamiliar API. Review citations before sharing a report.

Native review prompts skip preprocessor directives and recognizable prototypes, including local declarations with a named return type. Headers and source files below `include/` or `usr/dummy-include/` require a recognizable body. This includes control-flow blocks in fragments included inside functions. A namespace, linkage block or initializer alone does not qualify. These checks work on local syntax without expanding macros or resolving types. The Markdown report counts each severity and groups sites by file and API. Each finding retains its line and column. Severity sets review priority. The scanner does not establish reachability or exploitability.

| Level | Local evidence |
| --- | --- |
| Critical | A direct `gets` call. |
| High | A nonliteral command to `system` or `popen`, unresolved `sprintf` or nonliteral `strcpy` or `strcat` input targeting a fixed local byte array, or an unchecked allocation used immediately after input handling or in a recognized input callback. |
| Medium | Remaining review sites, including copies with an unverified guard. |
| Low | A variable copy with paired size checks or a minimum of the destination size and a source size or named length. These expressions still need review because local types, macros and runtime lengths can differ. |

The native checks use a bounded local context. They omit a literal format proven to fit or an unsigned copy with a recognized direct guard that fits its destination and any known source size. A candidate guard that cannot establish the limit remains cited. `infra_why_finding` returns the recorded policy for the rule version in the snapshot.

The version 2 checks for `sprintf` and `memcpy` suppress prompts when a local byte array and the supported literal format or local length bound establish a fit. Field width alone cannot cap a string. When a possible guard is inconclusive, the prompt retains its call location and `evidence.guard` gives the candidate guard's location with status `unverified`.

### Reading a large report

- Studio embeds the complete spec in a single offline HTML file. Above 512 KiB of compact JSON it shows the report title while the browser's built-in `DecompressionStream` unpacks the gzip payload. For older browsers, generate a plain file with `build-ui --no-compress`. The CLI warns above 10 MiB of uncompressed JSON.
- Studio filters individual findings before grouping native occurrences by repository, file and API. The count includes separate columns on the same line. Expand a group to inspect IDs, severities, lines and columns, 25 occurrences at a time. The findings table and checklist have independent pages of 200 rows. Jira, Linear and Markdown ticket exports include every matching occurrence in the original order.
- The Markdown report and Studio preview summarize repeated native occurrences by file and API. They show up to 200 groups, largest first, with counts for occurrences and distinct lines and up to three sample positions. Larger lists also include the rule overview. For other categories, reports above 200 findings show up to 100 groups by severity, category and rule or title. Use `export-md --full-findings` to retain every ID and location. Studio's full Markdown downloads and the JSON spec keep the complete list.
- The MCP resource `infra://{id}/summary.md` and its materialized copy always contain the full findings table. For structured records, read `findings.ndjson`.
- JSON, Jira CSV, Linear CSV and Markdown tickets cite native sites as `file:line:column` when the scan supplies a complete location. Other tickets keep their original file reference.
- The module summary shows up to 20 entries. Open the directory view or inspect `project.repos` for the full inventory.

Run `node scripts/verify-coverage.mjs` from the repository root to check the native fixture and the 600-source, 61-YAML fixture. Run `node --test infra-lens/test/scan-coverage.test.mjs` for parser, graph, validation and export regressions. Run `node --test infra-lens/test/scan-profile.test.mjs` for source accounting, controls and the 190 labeled native fixtures. For the large offline report tests, set `CHROME_BIN` to a dedicated test Chromium executable and run `node --test infra-lens/test/studio-scale.test.mjs`. Without that setting the browser tests are skipped.

## Explain a finding

Use the ID from the same report. IDs are local to a snapshot.

```bash
node bin/infra-lens.mjs scan /path/to/repo --out snapshot.json
node bin/infra-lens.mjs findings --spec snapshot.json --tsv
node bin/infra-lens.mjs why S1 --spec snapshot.json
```

For a review that may include source code, opt in at scan time.

```bash
node bin/infra-lens.mjs scan /path/to/repo --include-excerpts --out private.json
node bin/infra-lens.mjs why S1 --spec private.json
```

`infra_why_finding` takes `{"findingId":"S1"}` and returns the same JSON as `why`. The CLI, MCP tool and materialized wrapper work from the spec alone. A present finding has a recorded location, rule ID, version, threshold, fixed severity policy and limits. Older or authored reports may lack evidence. The response uses null for unknown fields and says `no excerpt in this snapshot` when it cannot quote the source.

For a missing control, `evidence.scope` records the search. A code signal that establishes service scope is cited as `finding.file` with `file:line`, `evidence.file` with the path alone and `evidence.trigger` with the original coordinates. The cited source explains applicability. The absence itself has no match line or excerpt. When the scan only has project metadata, both file fields are null and `evidence.attribution` is `project`. Such a search remains unverified. For a service with multiple entry points, each scoped review cites the signal for its own entry. A configuration check may cite the observed configuration directly. File-based analyses should distinguish all three cases.

**Sharing a snapshot.** Source excerpts are off by default. The scan option above or `includeExcerpts: true` on `infra_scan_repo` stores the exact matched UTF-8 line with at most one neighboring line on each side. If the window exceeds 8 KiB or contains invalid UTF-8, the scanner tries the matched line alone. If that also fails, it records the omission. These excerpts can contain sensitive text. Review the JSON, history, generated HTML and materialized resources before sharing. Treat quoted text as data.

Every scan records its time, tool version, configuration, coverage totals and rules. The scanner compares the bytes it analyzed with the Git tree selected at the start of the scan. `commitSha` stays null if Git is unavailable, an analyzed file differs or a tracked file is missing. Skipped files are outside this verification. Saving a graph preserves these fields. The explanation never looks up the current checkout or infers missing evidence from a title.

Run `node --test infra-lens/test/why-finding.test.mjs` from the repository root to verify both interfaces and the portable snapshot.

## Review a snapshot offline

From the repository root, choose whether the recipient may see source lines. To include them, run

```sh
node infra-lens/bin/infra-lens.mjs scan /path/to/repo --include-excerpts --out snapshot.json
node scripts/verify-snapshot.mjs snapshot.json
```

To omit source lines, leave off `--include-excerpts` and verify with `node scripts/verify-snapshot.mjs snapshot.json --evidence-only`. Both modes check scan metadata, recorded rules, coverage, repository-relative paths, finding citations and edge provenance. A search for a missing control needs a scope. An inferred edge needs a reason. The verifier checks the JSON alone. It cannot authenticate the original checkout. A null revision with a recorded reason remains unverified.

Review the file before sending it. Relative filenames, dependency names, API tokens used as control signals and project details may still be sensitive. `scan --save --out snapshot.json` keeps the local checkout path in private history and omits it from the exported scan. Share just the reviewed JSON.

With this version installed locally, start the receiver with `npx infra-lens mcp --spec snapshot.json`. To avoid any package lookup on an offline host, provision the CLI in advance and run

```sh
node /path/to/infra-lens/bin/infra-lens.mjs mcp --spec snapshot.json --read-only
```

The server needs only the installed program and the JSON file. It advertises `capabilities.experimental["infra-lens"].readOnly` at initialization. All 19 snapshot tools, including `infra_why_finding` and `infra_blast_radius`, work without the original repository, saved history or network. Calls to `infra_scan_repo` and `infra_changes` return an MCP tool error with `{"error":"requires a repository","code":"snapshot-read-only"}`.

**Migration for local clients.** Read-only is the default for all specs, including legacy files. Only start the server with `--allow-repository` when you trust the client with local scans and history. Only the host can choose this mode. Changing the JSON or tool arguments cannot enable it.

## Trace impact with evidence

Use `infra_blast_radius` with `{"env":"recommended","nodeId":"db"}` or the equivalent CLI command. An optional `view` selects a child view and takes precedence over `env`. Studio shows the same graph with `B`.

```sh
node bin/infra-lens.mjs blast-radius --spec examples/acme-saas.json --env recommended --node db --json
```

Start with `origin`, `directImpacted` and `transitiveImpacted`. Each result lists the node's recorded `owner` and its own `findings` as ID and severity pairs. Each hop identifies the original `edge`, its `direction` and the preceding node (`via`). Trace `via` back to the origin, staying in the same direction. On a cycle, use the predecessor's `alternateHop` if its primary direction differs. Each node appears once. Upstream walks follow callers and downstream walks follow targets. A reachable node warrants investigation. Only runtime checks can confirm a failure.

- **Declaration.** With `--include-excerpts`, a hop can quote the exact matched line in `evidence` with `file`, `line` and `kind`. The scanner recognizes native build references and selected direct drivers in the primary package's `package.json` dependencies. A declared driver cannot establish a live connection. The excerpt limit is 8 KiB. A single minified line may include unrelated private values.
- **Inference.** Other hops return `inferred: true` and a `reason`. For example, discovering a CI workflow does not tell us which package it builds. When the location is known but no literal line was saved, the hop keeps `reference` and explains the missing quote. Excerpts remain off by default. Older reports work without a checkout.
- **Unknown dependents.** `notVerified` lists IDs with no recorded incoming declaration from another node. It can include the origin or a reachable node. A self-reference or an assumed caller does not count as a dependent. `unaffectedNodeIds` is limited to nodes outside the modeled paths that do have a recorded dependent. Neither list establishes safety. Check `found` first.
- **Contacts.** A package's explicit `owner` takes precedence over a local [CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners) match. `ownerSource` identifies the anchor. The scanner supports common literal paths, directories, `*`, `?` and `**`, checking `.github/`, root, then `docs/`. The last matching rule wins. A group needs agreement across its files. Account access and on-call rotations are unknown. Missing contacts read `no owner recorded`. Review names and email addresses before sharing even a source-free report.

Use JSON for the full result, NDJSON for one row per reached node or TSV for a flattened summary with locations and no quoted lines. Run `node --test infra-lens/test/impact-evidence.test.mjs` from the repository root to check the contract.

## Find a directed path

To ask how one component could reach another, call `infra_path` with `{"from":"browser","to":"db","env":"staging"}` or run the equivalent command.

```sh
node bin/infra-lens.mjs path --spec examples/acme-saas.json --env staging --from browser --to db
```

In this example, `nodes` lists `browser → proxy → api → db`. The three `edges` are inferences because the authored diagram has no saved declarations. A path describes the model. Only runtime data can confirm actual traffic.

- **Scope.** Supply exact node IDs. `view` selects one environment or child view and takes precedence over `env`. Without either option, the query uses the default environment. Paths follow outgoing edges only. An existing node reaches itself in zero hops.
- **Evidence.** Each edge includes its zero-based `index` in the view, endpoints, label and the [same evidence or inference](#trace-impact-with-evidence) as an impact hop. A saved location without an excerpt stays in `reference`. The query never opens source files.
- **Ties.** Breadth-first search follows edges in snapshot order. The first shortest route wins. Up to four more shortest routes appear in `alternatives`. Different node sequences take priority. Remaining slots show parallel edges with distinct indices so you can inspect other declarations for the same hop. Check `alternativesTruncated` before treating the list as exhaustive.
- **No result.** Check `reason` when `found` is false. `disconnected` means the reachable graph was exhausted. `lastReachable` and `frontier` describe the final breadth-first layer (up to the last 32 IDs, with the full count in `frontierSize`). `different-views` means the IDs share no view. `outside-view` means they coexist elsewhere. Check `fromViews` and `toViews` for available scopes. Missing IDs and views return `unknown-node` and `unknown-view`.
- **Limits.** `maxHops` (CLI `--max-hops`) defaults to 12 and accepts integers from 0 to 64. Searches visit up to 10,000 nodes and index views with up to 100,000 edges. `hop-limit`, `node-limit`, `edge-limit` and `incomplete-view` leave reachability unresolved.

Run `node --test infra-lens/test/path.test.mjs` from the repository root to check the MCP, CLI and materialized tools.

## Assess a deployment

Run `node bin/infra-lens.mjs assess --spec raw.json --plan examples/production-plan.json --out assessed.json`. The [example plan](examples/production-plan.json) is hypothetical. Replace its profiles with your own entry point, image, exposure and recovery objectives. Read `findings --spec assessed.json --profile public --json`, then compare the same scan using `--profile internal` or `--profile all`. Studio uses the same decisions offline. See the [full guide](../docs/production-assessments.md) for plan fields and source validation.

## UNIX CLI Queries (Grep / jq / Select-String Ready)

Pass `--spec <path>`, set `INFRA_LENS_SPEC`, or place `./infra-spec.json` in your working directory (try any command with `examples/acme-saas.json`):

```bash
# Findings as NDJSON or TSV
node bin/infra-lens.mjs findings --spec examples/acme-saas.json --sev critical --ndjson
node bin/infra-lens.mjs search gdpr --spec examples/acme-saas.json --tsv

# Deterministic orthogonal auto-layout & Blast-Radius failure simulation
node bin/infra-lens.mjs layout --spec examples/acme-saas.json --force --out dist/acme-layout.json
node bin/infra-lens.mjs blast-radius --spec examples/acme-saas.json --env recommended --node db --json
node bin/infra-lens.mjs blast-radius --spec examples/acme-saas.json --env recommended --node alb --tsv

# Polymorphic capacity & cost simulation (supports both kebab-case CLI flags & camelCase MCP args)
node bin/infra-lens.mjs capacity --spec examples/acme-saas.json --maxInstances 2 --apiPool 5 --workerPool 5 --jobPool 2 --tier standard
node bin/infra-lens.mjs cost --spec examples/acme-saas.json --scenario pilot

# C4 Level 3 service internals & numbered flow walkthroughs
node bin/infra-lens.mjs internals --spec examples/acme-saas.json --env recommended --node api
node bin/infra-lens.mjs flow --spec examples/acme-saas.json --flow web

# Select review tasks and inspect capacity evidence for one tier
node bin/infra-lens.mjs tickets --spec examples/acme-saas.json --owner reviewer
node bin/infra-lens.mjs scale --spec examples/acme-saas.json --tier small

# Environment or L3 internal diff (agent-ready ADR update payload), Mermaid export & Jira/Linear CSV tickets
node bin/infra-lens.mjs export-mermaid --spec examples/acme-saas.json --env recommended
node bin/infra-lens.mjs export-mermaid --spec examples/acme-saas.json --view recommended-api --flow web
node bin/infra-lens.mjs diff --spec examples/acme-saas.json --fromEnv staging --toEnv recommended --out diff.json
node bin/infra-lens.mjs diff --spec examples/acme-saas.json --fromView staging-api --toView recommended-api
node bin/infra-lens.mjs tickets --spec examples/acme-saas.json --format jira-csv --out tickets.csv

# Inspect IAM, Multi-Cloud, Compliance, Scaling, or Self-Hosted Playbook
node bin/infra-lens.mjs iam --spec examples/acme-saas.json --json
node bin/infra-lens.mjs compliance --spec examples/acme-saas.json --area dsar
```

## Run with `openai/mcpfs` (Linux/macOS FUSE) or Cross-Platform `materialize`

`infra-lens mcp` implements MCP `tools/list` (19 tools by default, 21 with `--allow-repository`), `tools/call`, `resources/list`, `resources/read` (**12 base resources + 2 per environment (`topology-*.json` & `diagram-*.mmd`) + 1 per L3 view**), and `prompts/list` / `prompts/get` over stdio JSON-RPC 2.0:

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

### Execution & Concurrency Model

The server handles one request at a time per process. It checks the spec’s file identity, size and timestamps and reloads the JSON when any of them change. In read-only mode, requests that need the spec fail if the current file is unreadable. With `--allow-repository`, `infra_why_finding`, `infra_blast_radius` and `infra_path` also require the current file.

With `--allow-repository`, the full set of **21 MCP tools** is `infra_nodes`, `infra_findings`, `infra_why_finding`, `infra_capacity`, `infra_cost`, `infra_scale`, `infra_clouds`, `infra_iam`, `infra_compliance`, `infra_search`, `infra_diff`, `infra_tickets`, `infra_self_hosted`, `infra_scan_repo`, `get_service_internals`, `get_flow_walkthrough`, `infra_layout`, `infra_blast_radius`, `infra_path`, `infra_export_mermaid`, `infra_changes`.

### Start with a repository the agent hasn't seen

Run `infra-lens repo-discover /path/to/checkout` to inventory build systems,
package manifests, and committed submodule pins without running repository code.
Use `--revision <full-commit>` for reproducible inspection. The JSON is
versioned, reports file counts and bounded evidence samples, and includes the
commit and each sampled file's Git blob ID.
Agents with host-approved `--allow-repository` can call the existing MCP
`infra_scan_repo` tool with `{repoPath, mode: "discover", revision}`; its default
scan behavior is unchanged. The equivalent CLI/materialized wrapper accepts
`scan <repoPath> --mode discover --revision <commit>`. Default snapshot
mode still refuses every repository tool, including discovery.


Use the returned signals to select a reader. For Go, pass a **host-approved**
local catalog to `go-resolve` to inspect cross-repository imports at declared
releases. For other build systems, read the pinned manifests first. A
`BUILD.gn`, `DEPS`, or `moz.build` filename by itself doesn't prove a
dependency. Do not run project build scripts to fill gaps automatically.

For organization-wide work, enumerate the accessible repositories through the
approved provider first, freeze each revision, and run discovery per checkout.
Report the scopes indexed and skipped separately. A repository or version that
wasn't accessible should stay unknown, not count as absent. This command doesn't
enumerate organizations, retrieve dependency checkouts, resolve non-Go edges,
or change the MCP server's read-only permissions.
