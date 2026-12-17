# Resolve Go imports across pinned repositories

`infra-lens go-resolve` produces a separate JSON report. It does not modify a scan snapshot, merge an org topology, start an MCP server, download repositories, or execute Go. Provide a local catalog of Git roots. Relative checkout paths are resolved against the catalog file, not the shell's current directory.

```bash
# Use trusted local checkouts. The release tags and the commits must be present.
git clone --depth 1 --branch v3.6.0 https://github.com/etcd-io/etcd.git etcd
git clone --depth 1 --branch v3.6.0 https://github.com/etcd-io/raft.git raft
git clone --depth 1 --branch v1.4.0 https://github.com/etcd-io/bbolt.git bbolt
node /path/to/infra-lens/infra-lens/bin/infra-lens.mjs go-resolve \
  --catalog ./etcd-catalog.json --from etcd-server --out ./etcd-server.json
```

Use [the example catalog](../infra-lens/examples/etcd-catalog.json) with those directories as its siblings. Each entry names exactly one Go module and immutable Git commit. An entry with `version` can be a destination, and must have the corresponding stable Git release tag pointing at the supplied commit. Nested module tags include their module directory, e.g. `sdk/v2.1.0`. The module identity comes from committed `go.mod`, not GitHub org membership or a matching repo name. Use a trusted catalog and checkout: matching local origin metadata and a local tag is not independent verification of a remote tag, source authenticity, or signatures.

Omit `--from` to report imports from all catalog entries. Add `--import go.etcd.io/raft/v3` for an exact package filter (not recursive into subpackages). Each emitted edge cites the source import lines, the requirement, and a Go package declaration at the destination revision. Repeated import sites for the same snapshot and import path are grouped. `unresolved` records missing revisions, overrides, version mismatches, ambiguous modules and missing packages. A query with no matching observations is not proof of absence.

## Scope and limits

- Reads only regular files from pinned Git objects; the current worktree, untracked files and symlinks cannot establish edges. Skips tests, vendored subtrees, hidden directories and nested modules not explicitly cataloged. No Go compiler, network fetch, target hooks, or dependency installation.
- Supports stable semantic-version tags and a conservative subset of go.mod syntax. Pseudo-versions, pre-release tags, and modules stored in an alternate major-version subdirectory are not resolved in this version. Relevant replace and exclude directives stay unresolved.
- The kind is `go-import-at-declared-version`, **not** a verified build-list dependency or a call graph. A `require` is a minimum under [Go's MVS algorithm](https://go.dev/ref/mod#minimal-version-selection); a workspace, vendor mode, another module or build configuration can change the real selection. Build tags and platform activation are not evaluated. The report explicitly sets `buildSelectionVerified: false`.
- The package declaration is a proof that package source exists at that pin, not a symbol-level trace or proof that a target was built or invoked. The etcd pilot independently verified the bootstrap calls into Raft and the storage open call into bbolt by reading the relevant pinned source.

## Look up incoming imports in an authorized organization inventory

When you have pinned checkouts but not a list of Go modules, provide an inventory instead of a catalog. The inventory is a finite, operator-supplied allowlist, not a GitHub API query or proof that the organization has no other repositories. Copy the structure from [the etcd-io inventory](../infra-lens/examples/etcd-org-inventory.json); paths are relative to that file. An inaccessible known repository may be listed with `"availability": "unavailable"` and no checkout or commit.

```bash
infra-lens go-resolve --inventory etcd-org-inventory.json --import go.etcd.io/raft/v3
```

This scans the pinned Git trees for eligible root and nested Go modules. A module is eligible as a destination only if exactly one supported stable tag for its directory points at the pinned commit in the local checkout. Repositories with no eligible module and explicitly unavailable repositories appear in `inventory.repositories`; an absent match is not proof that other repositories have no imports. Invalid checkout pins, manifests or limits fail the command instead of returning a partially trusted graph. Scope and output never include checkout paths.

To constrain results to a specific destination revision, add `--to <versioned-id>` from the report's `snapshots` list. IDs in inventory mode are local to that inventory: they depend on repository and module order. A source that imports the same package at a different known declared release is reported as unresolved for this query (`different-declared-pin`), not as an incoming edge. Source references are **import locations**, not symbol call sites; no runtime or build claim follows. The default scan, Studio, and snapshot MCP tools remain unchanged; the opt-in organization report is a separate CLI JSON artifact.

### Optional direct function call evidence

With Go 1.22+ installed (tested with Go 1.27.5), add an exported function name and both exact target
filters. The helper compiles only Infra Lens's standard-library parser, with
module proxies, checksum network access, cgo and toolchain downloads disabled.
It never compiles or runs the target code.

```bash
infra-lens go-resolve --inventory etcd-org-inventory.json --to org-2.1 \
  --import go.etcd.io/raft/v3 --symbol StartNode
```

`symbolEvidence` reports direct package-qualified calls, their source lines
and the unique exported top-level function declaration at the pinned destination.
The qualifier must resolve to the imported package, not a local value with the
same name. Import-only uses, method calls, dot imports, generic instantiations
and function aliases are not direct call evidence here. Source parsing gaps are
explicit. The optional stage reads up to 8 MiB of source input per query and
does not perform a type-correct build or establish actual execution.

### View a single source query offline

Add `--snapshot` to a symbol query to export a separate read-only
`infra-spec.json`; the default report format remains unchanged. The saved
graph has one direction: caller module → pinned destination. Its topology is
static source evidence, not a runtime deployment. Use the same IDs from the
inventory report:

```bash
infra-lens go-resolve --inventory etcd-org-inventory.json --to org-2.1 \
  --import go.etcd.io/raft/v3 --symbol StartNode --snapshot --out calls.json
infra-lens path --spec calls.json --from org-1.8 --to org-2.1
infra-lens mcp --spec calls.json  # existing read-only infra_path
infra-lens build-ui --spec calls.json --out calls.html
```

The CLI and MCP path results carry call site, requirement and target definition
with repository and commit. A reverse query is outside the queried direction.
A searched source with no direct qualified call is different from a source
with no evaluated matching import or incomplete parsing. See `sourceScope`
in path responses and node notes in the Studio. No checkout paths or source
excerpts are exported. Bounds and unknowns apply beyond this single pinned
symbol query.
