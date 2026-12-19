# Historical upgrade baseline

This developer fixture replays the first slice of [Infra Lens #168](https://github.com/th3nolo/infra-lens/issues/168).
It answers two different questions. Which declared toolchains differed from an explicit request at a cutoff?
Which later changes agree with those observations? It makes no merge-order, release, deployment or installed-version claims.

## Run offline

From the repository root with Node 20 or later, run either case through the same entry point.

~~~sh
d=scripts/upgrade-baseline
(cd "$d" && sha256sum --check SHA256SUMS)
for case in etcd uv; do
  node "$d/replay.mjs" proposed "$d/proposed/$case.json"
  node "$d/replay.mjs" retrospective "$d/proposed/$case.json" "$d/held-out/$case"
done
node "$d/replay.mjs" proposed "$d/controls/vscode.json"
node --test "$d"/*.test.mjs
~~~

The evaluator needs only the reviewed JSON. It does no Git or network I/O, installs nothing and never evaluates repository text.
The optional `--snapshot` flag wraps the same JSON for the existing CLI's read-only MCP
resource `infra://upgrade-baseline/topology-baseline.json`. Tests compare those bytes for both modes and both families.
This checks snapshot transport. There is no new production planning endpoint or DAG in this slice.

- **Proposed** reads one input. The tests also run it from a directory containing only the input, CLI, reader and baseline module.
  It rejects later commits, unexpected fields and extra arguments. It has no PR lookup.
- **Retrospective** finishes the proposed computation before loading the comparison code and two separate files.
  The key preserves the captured source text, its SHA-256 and indexed rows. The receipt file preserves PR metadata,
  immutable Git IDs and selected before/after lines. It also holds the separate request-time observations for two omitted projects.
- **Version 1** uses UTC cutoffs, explicit policy targets, named adapters and per-branch snapshots.
  This slice examines one selected adapter per branch in a query. Facts retain root, profile or platform when evidenced. Evidence IDs resolve to request, commit, tag, file and line, checklist or PR records.
  A branch can differ, already be pinned, lack evidence or use an unsupported adapter. Inspect `coverage`, `status`, `reason` and `need`.
  A successful process exit means the replay completed. Coverage describes the supplied observations only.
- **Limits** include selected excerpts, a curated inventory and a reviewed policy. The reader does not discover an organization's repositories,
  execute CI, interpret general TOML or resolve a lockfile. There is no claim of blind out-of-sample recall.
  [Coverage at the 32 Golden revisions](coverage.md) is independent of Golden scoring.

## Go coordination at 2024-10-01 18:27:04 UTC

The cutoff is one second before [etcd #18665](https://github.com/etcd-io/etcd/issues/18665) opened.
The trial request explicitly sets etcd main to 1.23.2 and both maintenance branches to 1.22.8.
It never resolves a moving “latest”. The 31 cited Go module roots retain their own module, minimum and
toolchain directives. A version file and a CI or release selector corroborate each branch.
For example, [main go.mod lines 3–5](https://github.com/etcd-io/etcd/blob/2c971109267d9d29ef7cb901148931bdbd55762a/go.mod#L3-L5)
distinguish Go 1.23 from toolchain go1.23.1. The [release job](https://github.com/etcd-io/etcd/blob/2c971109267d9d29ef7cb901148931bdbd55762a/.github/workflows/release.yaml#L10-L14)
reads [the 1.23.1 version file](https://github.com/etcd-io/etcd/blob/2c971109267d9d29ef7cb901148931bdbd55762a/.go-version#L1).
[PR #18666](https://github.com/etcd-io/etcd/pull/18666) then changed [the actual directive](https://github.com/etcd-io/etcd/blob/4e9ed2cff3e411f32c4e185ae900fe08c7fb09f7/go.mod#L5) and the version file.

Policy v1 carries a requested patch to a direct publisher for coordination only when all of these agree.

1. The reviewed [core mapping](https://github.com/etcd-io/etcd/blob/2c971109267d9d29ef7cb901148931bdbd55762a/Documentation/contributor-guide/dependency_management.md#L146-L162) names that repository.
2. The requesting root directly requires the matching published module, without a local replacement.
3. The exact required tag resolves to a commit in one eligible publisher branch at the cutoff.
   bbolt v1.4.0-alpha.1 resolves to `05bc008d6382` on main and v1.3.11 to `d128a10000a9` on release-1.3.
   Raft v3.6.0-alpha.0 resolves to `f1c02c9909c0` on main. The older etcd lines use in-tree Raft.

The pilot matched **six of nine** checklist items. Three targets were requested directly, three came from the reviewed mapping.
None of the shared owners, matching versions or checklist entries establishes merge order. The baseline emits no ordering edges.

| Repository and branch | At cutoff | PR base | PR head | Landed | Observed change |
| --- | --- | --- | --- | --- | --- |
| etcd main [#18666](https://github.com/etcd-io/etcd/pull/18666) | 2c971109267d | 2c971109267d | 8650df286881 | 4e9ed2cff3e4 | 1.23.1 → 1.23.2 |
| etcd release-3.5 [#18669](https://github.com/etcd-io/etcd/pull/18669) | 594427d28cf1 | 594427d28cf1 | 602176869483 | ce8696525d6a | 1.22.7 → 1.22.8 |
| etcd release-3.4 [#18670](https://github.com/etcd-io/etcd/pull/18670) | b1bdb4742fb9 | b1bdb4742fb9 | 2cd7c9d6c04a | fe7d1904d256 | 1.22.7 → 1.22.8 |
| etcd main [#18743](https://github.com/etcd-io/etcd/pull/18743) | 2c971109267d | 54db7f053059 | 482eac31e498 | 264d329321b3 | Changelogs for 3.4 and 3.5 |
| bbolt main [#836](https://github.com/etcd-io/bbolt/pull/836) | 9071fa9eb6d0 | 9071fa9eb6d0 | bb993663a7ae | ef74b861c815 | 1.23.1 → 1.23.2 |
| bbolt release-1.3 [#837](https://github.com/etcd-io/bbolt/pull/837) | 81df7a3cff3a | 81df7a3cff3a | bdab6714fe8b | e79ff94412f6 | 1.22.7 → 1.22.8 |
| raft main [#228](https://github.com/etcd-io/raft/pull/228) | d07c2730f95d | 01b0aa766049 | a4d3db1ba91f | 12f0e5dc1b5b | 1.23.1 → 1.23.2 |
| gofail master [#85](https://github.com/etcd-io/gofail/pull/85) | ce9bea560287 | d7e0fa45c483 | fce960dd8ab1 | 8a51333cbe18 | 1.22.7 → 1.22.8 |
| auger main [#137](https://github.com/etcd-io/auger/pull/137) | 7dde9336c48b | a9893521f102 | 9bfc3c21887c | 8cf936885f5b | 1.23.1 → 1.23.2 |

The three omissions stay visible. The changelog requires a separate documentation policy. Auger needs prior evidence of coordination.
A gofail dependency alone does not establish rollout scope. Its checklist entry says main and 1.23.2, while the PR targeted master and
[the landed module](https://github.com/etcd-io/gofail/blob/8a51333cbe18bd72bf6f4d983b56355a61fb6cfb/go.mod#L3-L5),
nested module and version file all say 1.22.8. The discrepancy remains a conflict. No change to gofail main is inferred.
The optional audit verified all 47 changed paths across these nine PRs, including the separate CI version edits in bbolt.

## Independent Rust calibration

The explicit request for astral-sh/uv main is channel 1.89 at 2025-08-07 23:59:59 UTC.
At `8968d783de58`, the [toolchain](https://github.com/astral-sh/uv/blob/8968d783de58b0c475f65433f8d8668243811210/rust-toolchain.toml#L1-L2)
said 1.88. The [workspace minimum](https://github.com/astral-sh/uv/blob/8968d783de58b0c475f65433f8d8668243811210/Cargo.toml#L13-L15)
was 1.86. The fixture preserves one inheriting Cargo member, target-specific configuration, an explicit Windows CI target and the minimum-version job.
[PR #15157](https://github.com/astral-sh/uv/pull/15157) used base `8f71d239f816`, head `376c13e783b5` and
[squash commit 57df0146e285](https://github.com/astral-sh/uv/blob/57df0146e2850cc1746160357d448cf29e4829f9/rust-toolchain.toml#L2).
The selected toolchain file changed to 1.89 and the root Cargo.toml blob stayed identical.
This verifies **one of 37 changed paths**. It tests the shared format and comparison logic for a single workspace,
without independently scoring cross-repository Rust discovery, execution or downstream releases.
The separate VS Code control preserves its pinned .nvmrc and returns `unsupported_adapter`.

## Independent Git audit

Fixture acquisition was separate. For each branch, the historical sample is the first commit on the first-parent chain
whose committer timestamp is at or before the cutoff, walking from a captured ref tip. This reconstructs visible history.
It cannot establish the exact time a ref was pushed. Only the retrospective files carry later tips, adjacent successors,
PR metadata and merged changes. The full [Go](held-out/etcd/receipts.json) and [Rust](held-out/uv/receipts.json)
receipts distinguish the base, head, parents and result. GitHub's PR metadata establishes the PR number and target branch.
Git verifies the objects and history. A squash head need not be a parent.

For an additional audit, provide trusted local bare stores at `CACHE/owner/repo.git` with the recorded first-parent history,
annotated tag objects and selected blobs at the cut, PR base, head and result. Network protocols and lazy fetching are disabled.
The Git check fails on missing objects or altered lines. These stores are unnecessary for ordinary fixture replay.

~~~sh
node scripts/upgrade-baseline/verify-git.mjs scripts/upgrade-baseline/proposed/etcd.json scripts/upgrade-baseline/held-out/etcd CACHE
node scripts/upgrade-baseline/verify-git.mjs scripts/upgrade-baseline/proposed/uv.json scripts/upgrade-baseline/held-out/uv CACHE
~~~
