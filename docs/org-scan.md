# Scanning several repositories

Supply a host-authorized inventory, with one checkout per canonical repository.
The input names the repository identities; directory names do not.

```json
{
  "version": 1,
  "organization": "Backend platform",
  "repositories": [
    { "repo": "example/service", "checkout": "./service" },
    { "repo": "example/library", "checkout": "./library" }
  ]
}
```

Relative checkouts are resolved from the inventory file. A checkout must be a
local Git working-tree root; optionally add `revision` with the full commit SHA
that the analyzed files must match. The tool does not fetch missing checkouts,
run builds, or install dependencies.

```sh
infra-lens scan-org --inventory repos.json --out org.json
infra-lens build-ui --spec org.json --out org.html
infra-lens export-mermaid --spec org.json --out org.mmd
```

The Studio topology and Mermaid diagram show joined repository identities.
The Studio evidence section and `org` in the JSON also report unscanned
destinations, unresolved declarations, and failed scans. An exact joined
identity is case-insensitive; fork/upstream metadata does not join the fork to
the upstream. Sites retain the declaring repository's commit and source line.
A destination checkout does not prove the resolver selected its revision, nor
does a declaration prove a build or runtime relationship.

The output includes the supplied checkout paths. Use relative paths or keep the
report private if the paths are sensitive.

An otherwise unresolved Go `require` can join to a unique local publisher
that declares the exact module name in its pinned root `go.mod`. The edge
keeps the consumer citation and adds the publisher file, line, blob and
commit. Direct source identities and operator mappings take priority. Missing
or ambiguous publishers remain unresolved. Static root npm `package.json` names (excluding private packages), Cargo
`[package]` names, and Python `pyproject.toml` `[project]` names also
participate, within their own ecosystem. Python names use normalized
case and separators. This does not infer registry ownership, released
versions, nested publishers, Cargo package aliases, or dynamic setup.py metadata.

`org.unmatchedSummary` reports all raw ledger rows by reason and evidence
reason, with explicit totals and zero counts. Rows with pinned publisher
candidates stay marked as unresolved when ambiguous; a bounded sample
references the corresponding raw row indexes. Names with no supported
destination remain unknown. Separately, known out-of-inventory edges and
known-but-unscanned inventory endpoints report their edge and site counts.
These do not add to the unmatched-row total. The default command writes a
human summary to stderr, leaving JSON on stdout. `--json` and `--ndjson`
suppress the summary on stderr; NDJSON contains one spec record per scan.

### Dependency classes

The Studio topology and Mermaid export show in-set `library` and `source`
declarations by default. Add `scan-org --include-non-architecture` to include
verified build-tool, optional and other non-architecture declarations. This
does not add external endpoints or change the raw edge ledger.

In `org.edges`, `inSet` means the destination was scanned. Use `joined` to
count verified inter-repository edges. `joinStatus` distinguishes `joined`,
`self`, `identity-unverified`, and `destination-not-scanned`. A nested module
depending on its own repository is internal; a Node version pin matched through
the runtime-name convention does not establish the repository identity. Both
retain their literal evidence in the ledger even with opt-in enabled.

Each declaration site records its class and, when present, its manifest
section. A joined edge with more than one class is marked `mixed` and lists
all classes. The topology cites an included site, so a build declaration
cannot be the sole evidence for an edge shown as a library.

## Historical source imports

`org.vendoringProvenance` is separate from dependency edges, topology, and the
Golden score. For GCC's libsanitizer import, the scanner reads the pinned
`README.gcc` upstream declaration and `MERGE:1` revision from local Git blobs.
It reports the recorded LLVM compiler-rt origin even without an LLVM checkout.
If an LLVM checkout is in the inventory, only its exact recorded revision
qualifies for a blob comparison. That comparison reads just the named Git
objects and can still succeed if the repository-wide graph scan fails. It does
not add a scanned repository or graph edge. Identical bytes at a different commit are
not verification of the import.

The witness status is `matching-blob`, `different-blob`, `revision-mismatch`,
`upstream-not-scanned`, `upstream-checkout-unverified`, or `blob-unavailable`. A matching witness covers one
file, not whole-tree equality or a live build/runtime dependency. The scan
does not fetch missing objects. When serving a saved organization spec
with MCP, `infra://organization-dependencies/vendoring-provenance.json`
returns the same rows as the CLI.

A clean Git checkout explicitly configured by committed attributes to materialize
CRLF line endings can still qualify for source provenance. Infra Lens verifies
that reversing **only** uniform CRLF produces the exact pinned blob and verifies
the committed attributes in an isolated Git context. Filters and arbitrary
edits are never accepted by this path. When used, the scan receipt records
`revisionVerification.normalization: "pinned-crlf"` and the affected file count.
On Git versions before 2.40, an isolated temporary index is populated from the
pinned tree instead of using `check-attr --source`. Neither path reads or
modifies the repository's staged index for this verification.
