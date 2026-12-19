# Repository dependency evidence

Run an ordinary scan with the dependency layer enabled:

    infra-lens scan /local/repo --include-dependencies --out snapshot.json

This projection is opt-in. It does not alter the existing deployment graph, install packages, clone submodules, interpret semver, or resolve a runtime graph. It accepts an optional explicit host-managed map:

    infra-lens scan /local/repo --include-dependencies --dependency-map /trusted/dependencies.map.json --out snapshot.json

The supplied map replaces the bundled one. Infra Lens never reads a same-named file from the scanned repo as policy. The map is JSON with schemaVersion 1 and an entries object keyed by the declared string. Each entry supplies repo as owner/name and may supply upstream separately; a fork is not its upstream. A conflicting map cannot override a source-backed identity. The snapshot records the semantic map digest and the dependency evidence digest.

The dependencies block contains nodes, edges, nameMatches, and gitlink availability. An edge targets the ID of a dependency node, with its declared string preserved. The actual scan origin is the repository supplied by the host, not a claim in the scanned manifest. Each edge names its kind: manifest, submodule, vendored, or version_pin. Source sites identify exact files and physical lines. Directory witnesses instead carry kind directory, working-tree origin, and no line number; an unpaired Git link has no declaration line. A basename alone is available for review as a medium-confidence name match, not a canonical repo join.

Supported manifest declarations include JSON package dependency sections (and Composer require/require-dev), Go require, Cargo dependency tables, Pipfile packages, Python project/optional/build requirements and literal requirement lines. The evidence layer is a static reader for those forms, not a general TOML or Git config interpreter; unsupported/ambiguous forms stay unproven. A literal version is reported without evaluating it. Runtime pins include .nvmrc and package.json engines.node, plus the known Ollama LLAMA_CPP_VERSION root pin. A present declaration is not evidence that a dependency was installed, built, used or shipped.

With Python 3 available, root `setup.py` can provide bounded static evidence: literal
`install_requires` / `extras_require` and the recognized lookup-list pattern
used by Transformers. The isolated helper parses the source AST from stdin
without importing or executing the file. It does not resolve dynamic values,
arbitrary aliases or control flow. Inputs larger than 64 KiB, unsupported
shapes, or unavailable Python yield no `setup.py` declarations. The pin
`260ff4cbf5dffd77e001d4fd5f09fea2bd662dd7` in Transformers declares
`torch>=2.6` at `setup.py:143` under the optional Torch extra; it does not
mean every installation includes PyTorch.

A submodule needs a matching mode-`160000` gitlink in the pinned local Git
tree. An empty or uninitialized checkout still qualifies. Infra Lens reads
the URL and optional branch from the root `.gitmodules` and never fetches
the submodule. Supported GitHub sibling URLs are described below.

Without a matching gitlink, the declaration keeps its URL, branch and safe
source lines as unresolved evidence (`gitmodules-entry-without-gitlink`).
If the tree cannot be verified, as in a source archive or an edited
`.gitmodules`, the reason is `gitlinks-unavailable`. Neither an operator map
nor a matching inventory entry can promote these declarations. A gitlink
without a declaration retains its pin and has no inferred URL.

The layer includes declaration quotes and does not export absolute checkout paths. Conventional credential-bearing URLs and lines with explicit credential fields are excluded from quotes. This is not a general secrets scrubber: review the output before sharing a private repo's snapshot.

## Dependency coverage

An analyzed file can have incomplete dependency evidence. When a declaration
needs a source line longer than 8,192 UTF-16 code units after the quote
safety check normalizes URL escapes, Infra Lens omits that declaration and
keeps other eligible lines. It records `dependency-line-too-long` in
`project.coverage.capsApplied` with the path, affected line numbers, limit
and number of omitted declarations. A declaration spanning several long
lines counts once. The record contains no source text.

The collector skips inputs longer than 2,097,152 UTF-16 code units before
parsing and reports `dependency-input-too-long` without a declaration count.
The same limits appear in `scanMeta.config.limits.capsApplied` and on affected
`scan-org` repository rows. Capped manifests stay out of
`dependencies.observedManifests`, so a file-scoped negative cannot rely on
an incomplete sample.

## Verified source excerpts

The CLI was exercised on local copies of these publicly identified files; these are excerpt/source checks, not whole-repository or cross-repo acceptance runs:

| Source | Commit | Expected and observed |
| --- | --- | --- |
| pingcap/tidb | 780ee75f72ade7ae0e236d10188d4f163880596c | go.mod:44 Pebble v1.1.4-0.20250120151818-5dd133a1e6fb; go.mod:145 etcd vanity module |
| vllm-project/vllm | 0baddc70506291acb8871dd02b444fe83e13fa4f | pyproject.toml:10 torch == 2.14.0; requirements/common.txt:11 transformers >= 5.18.0, < 5.28.0 |
| rust-lang/rust | 17067e9ac6d7ecb70e50f92c1944e545188d2359 | .gitmodules:6 cargo and .gitmodules:30 LLVM fork |
| ClickHouse/ClickHouse | 93375931c794d2eafa0f8441bd97efcde8c297b7 | .gitmodules:150 LLVM fork |
| freebsd/freebsd-src | 3c8046f1b9ae31d270db139f81af1deaeda9d6be | contrib/llvm-project directory observed via llvm/LICENSE.TXT, canonical repo provided by operator map |
| elastic/kibana | 328d1ad037e5a8b8ed30703e94cc66f2523c21dc | package.json:76 Node 24.24.0 |
| ollama/ollama | f15458bf676886a48e2d8792f8cf6735fae19794 | LLAMA_CPP_VERSION:1 b13448 |
| microsoft/vscode | d7bb2240ca0ae9c22e12d45340180def0d7eed7e | .nvmrc:1 Node 24.23.0 |
| vercel/next.js | f9319615037ba9fb54ae30cbbcf2b019125d113c | packages/next/package.json:389 Node >=20.9.0 |

Synthetic Git fixtures independently exercise commit association, a gitlink with no working tree and an unpaired gitlink.

A separate blobless Git tree check verified the exact .gitmodules blob and exercised the collector without populating the checkout:

| Source | .gitmodules blob | Path | Gitlink |
| --- | --- | --- | --- |
| rust-lang/rust | 97a0c0c54cf9f46d561f03bdd9ca3cdb87d054d3 | src/llvm-project | acaea3d2bb8f351b740db7ebce7d7a40b9e21488 |
| rust-lang/rust | 97a0c0c54cf9f46d561f03bdd9ca3cdb87d054d3 | src/tools/cargo | 99624be96e9d213b0e9b1e36451271f24e4a41d8 |
| ClickHouse/ClickHouse | 5897f43c2798a41de98cc9e9c064ac6294ba5c73 | contrib/llvm-project | 3a1e9de8e616f921b9e22e9c94cd5318334469bf |

All three records had hasWorkingTree false. The corresponding source commits appear in the excerpt table above.

### Go replacement and exclusion evidence

For a Go require edge, a matching version-specific replace takes precedence over
a wildcard replace in that same go.mod. The original module/version stays in
declared/version, and override records the replacement target, version and
line. Exclusions on the same module remain visible, even if the excluded
version equals the required version. Local, unsupported and ambiguous
replacements do not resolve back to the declared upstream. This projection
reports what the file declares; it does not evaluate go.work, build selection,
or the result of Go's module graph resolution.

### Relative and nested submodules

The [Git submodule manual](https://git-scm.com/docs/git-submodule) explains that
a sibling remote uses `../name`, not `./name`. Infra Lens resolves only sibling
GitHub repositories here, using the checkout's single local `remote.origin.url`
(no config includes, remote requests, or URL rewrites). The declared URL remains
unchanged; the edge identifies the derived origin separately and uses
`identity.source = "gitmodules-relative"`. Unlike the Git tree and gitlink, the
local origin configuration is mutable and is not certified by the commit.
Other hosts, parent traversal beyond the owner, and unsupported layouts stay
unresolved unless the operator provides a separate explicit mapping.

Nested `.gitmodules` files are recorded but are not opened or interpreted as
part of their superproject. If a nested file is below a verified gitlink,
the skipped-evidence entry identifies the gitlink and its destination when
known. Scan that checkout independently to see its own submodules.

An opt-in scan reads the exact checkout-root `vendor/modules.txt` path as Go
vendoring evidence. It records each literal module/version header, its line,
and any explicit metadata. An accompanying replacement (including a
replacement-only trailer) is preserved but does not establish a canonical
destination. Non-GitHub module declarations remain unresolved. The file is
evidence of the vendoring declaration, not proof that all vendor bytes are
present, authentic, or linked by a build.

Manifest entries using a literal Cargo Git URL, npm GitHub shorthand, Python
PEP 508 Git reference, or pip Git requirement can cite an explicit repository
without a registry or checkout. Ref fields are recorded as declarations, not
verified checkout commits. Local Cargo paths are not repository links; unsupported
hosts stay unresolved. Git URLs with credentials or unsafe parameters are not
quoted or exported.
