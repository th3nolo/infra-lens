# Real-repository support baseline

[Machine-readable inventory](real-repository-baseline.json): 50 public
repository snapshots scanned and two named internal repositories unavailable.
The snapshot is a baseline at Infra Lens `cf0af04`, not a report on a
later patch or the head of any target. No target builds, dependencies or
runtime traffic were exercised. A passing scan only demonstrates that a
spec was produced.

## Measure a feature, not a repository name

Each row has a default for untested features and optional per-feature
observations. Observation tuples are `[status, infra-lens issue number]`.
A feature labelled partial or unsupported describes the observed workflow
at that revision, not every possible source shape in that project.

- **Verified:** checked against independent source, or executed against an
  explicit outcome for the named feature and scope.
- **Partial:** some required relationships or views are missing or wrong.
- **Unsupported:** the tested workflow is unavailable in the baseline.
- **Not applicable:** the workflow does not apply, with an explicit reason.
- **Unavailable:** source or required evidence is inaccessible.
- **Not run:** no result. Do not treat this as a pass or fail.

For new regression fixtures, cite both ends of a graph edge, its kind
and direction, and the exact revisions. For a path or impact query,
compare the CLI result with read-only MCP and exported views where the
feature is exposed. Keep browser interaction separate from HTML generation.
For assessment, cost, capacity, IAM and compliance, missing runtime or
deployment inputs must remain unknown; a correct omission is not lost
support. For history, compare two explicit revisions. Store the
reproduction command and limits with each new receipt.

## Findings

| Finding | Issue |
| --- | --- |
| Organization inventory and exact-version relationships | [#68](https://github.com/th3nolo/infra-lens/issues/68) |
| Firefox build and vendored WebRTC provenance | [#69](https://github.com/th3nolo/infra-lens/issues/69) |
| LLVM first-party CMake ownership | [#70](https://github.com/th3nolo/infra-lens/issues/70) |
| Agent discovery entry point | [#71](https://github.com/th3nolo/infra-lens/issues/71) |
| Chromium DEPS and GN | [#72](https://github.com/th3nolo/infra-lens/issues/72) |
| Odoo addon dependency graph | [#73](https://github.com/th3nolo/infra-lens/issues/73) |
| Linux Kbuild object-to-source association | [#74](https://github.com/th3nolo/infra-lens/issues/74) |

The [existing pinned OSS suite](../../scripts/oss-regression/README.md)
remains the CI regression gate. The baseline does not replace it or fetch
these 50 repositories on every PR.

## Post-merge receipts

[Replay at scanner commit `9fe7c9b`](postmerge-9fe7c9b.json) records new,
bounded evidence for four targets without changing the original 52 rows.
The receipt names the commit, tree and regular blobs under test; feature
states apply only to the recorded scope. Unlisted features were not run in
this replay. This is not a new full-scan timing or coverage baseline.

| Target and input scope | Verified outcome and limits |
| --- | --- |
| Linux, four pinned KVM files | Followed the x86 KVM Makefile include and the fragment's default to `virt/kvm/kvm_main.c`. Strict spec passed. Directed path and dependent impact matched read-only stdio MCP; reverse path absent only in the subset. Not an evaluated kernel configuration. |
| Odoo, two pinned addon manifests | Found `sale_management → sale` at line 38 through CLI and read-only stdio MCP. Strict validation rejected the generated edge ([#83](https://github.com/th3nolo/infra-lens/issues/83)). No installed addons, Python inheritance or runtime calls were verified. |
| PyTorch, pinned committed tree | Discovery and trusted-repository stdio MCP agreed on 22,342 tracked entries, 34 Gitlinks and the exact sampled FP16 pin. No submodule checkout, submodule authenticity or relationship inference. |
| etcd server, exact catalog of etcd/Raft/bbolt | CLI reports four package imports at declared versions, with 97 unresolved paths. Two call sites and two definitions were checked separately against pinned blobs; the CLI does not resolve symbols, Go build selection, or runtime behavior. No MCP or Studio surface for this report was tested. |

Studio HTML and Markdown contain the recorded graph citation file for
the Linux and Odoo subset. That verifies artifact generation and the
presence of the citation, not browser behavior or complete report parity.
No CI replacement, runtime assessment, history, or browser test was
added. Piper and the private Windows source remain unavailable.

## Current, scoped evidence

The [verified coverage overlay](verified-coverage-17da54d.json) adds scoped
post-baseline receipts without modifying the historical inventory. Generate
the full target × capability matrix with:

```sh
node docs/benchmarks/project-verified-coverage.mjs --json
```

The overlay verifies 27 cells out of 728 **within the exact scopes named**:
Linux Kbuild, Odoo addons, LLVM source attribution and CI Compose, declared
etcd imports and the separate direct-call replay, Chromium/V8, and Firefox's
patched vendored WebRTC. It does not carry a historical scan forward as
current evidence. The other 673 accessible cells are `not_run` in this view;
the 28 cells for Piper and Windows remain `unavailable`. The view describes
recorded receipts at their scanner commits, not a continuously updated report
about HEAD or every capability in a repository.

The [sources suite](golden-regression.md) and [browser suite](golden-browser-regression.md)
retain their separate replay contracts. The direct Go call replay is not a
Golden CI claim. The [Next.js transport receipt](next-mixed-workspace-receipt.md)
documents a scoped defect at the older scanner revision; it is not promoted to
current support or marked corrected by surface parity.

## Reproduce the post-merge receipt

Run with Git and Node 20+ against a trusted local copy of the pinned
repositories. See [the frozen inventory](real-repository-baseline.json)
for the exact commits. Pass an input directory containing `linux`,
`odoo`, `pytorch`, `etcd`, `raft`, and `bbolt`. `linux` and `odoo`
can be bare or partial Git repositories with the listed blobs already
present. The other four require Git checkout roots; the Go destination
release tags must be present as described in the
[resolver guide](../go-repo-resolver.md). No dependencies or target code
are installed, run, or checked out by the replay.

To reproduce the historical scanner exactly, run this script from
`docs/benchmarks/` in a detached worktree at the recorded scanner commit
(copy the script there; it did not exist at that commit):

```sh
node docs/benchmarks/replay-postmerge.mjs /path/to/pinned-inputs
```
