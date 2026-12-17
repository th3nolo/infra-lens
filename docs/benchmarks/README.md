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
