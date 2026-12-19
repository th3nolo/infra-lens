# Reconstructed organization Golden, v1

Historical record. The current acceptance contract is [Golden 32 v2](golden-32-v2.md).

This is a **new reconstruction**, not a replay of the original assessment.
The user confirmed 32 repository IDs across 31 GitHub owners. Revisions are
from the separate versioned real-repository coverage baseline, not presumed
to be the original commits. The two Ollama and VS Code revisions separately
identified from issue #114 are comparison witnesses, not substitutions for
these pins. The 12-repository public smoke remains separate.

The input freezes 16 relationships (11 measurable, 5 explicitly pending) and
7 **direct, file-scoped** negative controls. Labels came from pinned upstream
source before executing Infra Lens. TypeScript dev entries and vLLM's build-time
Torch requirement are static declarations, not proof of installed artifacts.
Upstream attribution for the Rust and ClickHouse forks may match official
LLVM while explicitly reporting `joined: false` and the actual fork ID. Exact
joins still require the physical endpoint. An absent, skipped, or unverified
manifest cannot clear a negative. Repo-wide or runtime absence is not claimed.

## Reproduce

Use clean, full worktrees under `CLONES/owner/repo` at the exact revisions in
the JSON. Do not recurse into submodules; the pinned source gitlinks are the
evidence. Both scan entry points reject sparse checkouts and index flags that
hide tracked files from normal Git status. To verify sources only, sparse worktrees with the cited blobs
available also work.

```sh
node scripts/golden-regression/verify-org-32-sources.mjs CLONES
node scripts/golden-regression/check-org.mjs \
  scripts/golden-regression/org-32-reconstructed-v1.json CLONES org-report \
  --expected-membership scripts/golden-regression/org-32-reconstructed-v1.membership.json
```

The first command checks pinned objects and reviewed negative-manifest anchors,
not scanner detection. The second requires every non-reference repository to
scan, rejects substitutions in membership or the frozen attribution map, and
fails on missed measurable cases, unclear negative controls, or invalid
citations. Five pending rows preserve the source-level gaps instead of claiming
coverage. Report join, attribution and pending states separately.

## Low-disk replay

The commands in this section reproduce v1 from the [previous runner at
`283dd13`](https://github.com/th3nolo/infra-lens/tree/283dd13bdcef7dddab73d13d69b99f889f0a52ef);
on current main the batch runner defaults to v2.

When full trees do not fit side by side, run batches in a dedicated trusted
scratch directory. The runner scans one full, clean checkout at a time,
retains the referenced Git objects and a local receipt, then discards the
full worktree it created. It never changes the default scan-org rules.
The final join pass rechecks each citation, gitlink and publisher against
pinned Git objects and builds one global graph. Do not import untrusted
receipts; they are local intermediates, not signed attestations. Receipts
recording an earlier worktree-check version (or none) require a fresh scan.
An incomplete
run still fails; a sparse clone alone cannot substitute for the full scan.

```sh
node scripts/golden-regression/replay-org-batched.mjs SCRATCH
# Or select subsets into the same SCRATCH directory, one invocation at a time:
node scripts/golden-regression/replay-org-batched.mjs SCRATCH etcd-io/etcd
node scripts/golden-regression/replay-org-batched.mjs SCRATCH --replay-only
```

The result is `SCRATCH/report.json`. Allow room for the largest individual
checkout as well as the retained receipt objects. The runner does not install
dependencies, recurse into submodules or execute code from inputs.

The scratch clones use Git blob bytes without checkout line-ending/filter
conversion. This matters for Godot: the normal checkout rewrites some Visual
Studio files to CRLF, so the scanner correctly declines their pinned
provenance. This preparation does not weaken byte verification or change
global Git settings. Compact evidence objects are transferred from the local
full clone before it is removed, not downloaded a second time.

For a large checkout whose single Git request times out, use the optional
Python standard-library helper on a dedicated disposable directory. It resumes
from already fetched pinned objects, retries transient requests, narrows
failed batches, and checks out **offline** only after every tracked blob is
present. It does not reduce the input surface:

```sh
python3 scripts/golden-regression/hydrate-org-checkout.py \
  SCRATCH/active-full-chromium chromium/chromium 76fa3c1782406c63308c70b54f228fd39c7aaa71
INFRA_GOLDEN_RECOVER_REPO=chromium/chromium \
INFRA_GOLDEN_RECOVER_ROOT=SCRATCH/active-full-chromium \
  node scripts/golden-regression/replay-org-batched.mjs SCRATCH chromium/chromium
```

If worktree materialization would not fit, set
`INFRA_HYDRATE_OBJECTS_ONLY=1` during downloads and perform the exact offline
checkout after freeing space. An object-only directory is not a validated
scan. The recovery option accepts only a clean, pinned disposable worktree
under the runner's scratch directory.

## Verified replay

The December 18 replay [receipt](org-32-reconstructed-v1.receipt.json) records
32/32 pinned repositories, 11/11 measured relations, 7/7 clear scoped controls,
zero invalid citations, and five explicitly pending cases. The 1,181 extra
edges are unscored. This verifies the reconstructed benchmark, not the
original historical acceptance set.

The original reconstructed run scanned the full pinned FreeBSD checkout. The
FreeBSD-to-LLVM row remains pending because vendored-tree and build evidence do
not establish an exact upstream LLVM revision; the earlier “scoped checkout”
wording in the frozen corpus describes source verification, not that scan.
