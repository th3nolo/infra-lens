# Golden 32 v2 checkout coverage modes

The [published corpus](golden-32-v2.json), its [frozen membership](golden-32-v2.membership.json),
and the [published explanation](golden-32-v2.md) are preserved byte-for-byte.

- **Default: `golden-32-v2-full-chromium-v1`.** Require a full, clean,
  independently verified Chromium checkout at `0e373515f153550e0fecece02c3d7a90e01ad019`
  in addition to the other 31 checkouts. The four Chromium relationship labels
  remain pending, not measured. A missing, wrong-revision or incomplete Chromium
  checkout cannot satisfy default coverage.
- **`--published-v2`: `golden-32-v2-published-v1`.** Reproduce the published
  31-checkout plus one reference-only policy. Chromium is not scanned and its
  receipts are not used in the join. Neither mode changes membership or any label.

Full checkout CLI (add `--published-v2` to select the published mode):

```sh
node scripts/golden-regression/check-org.mjs scripts/golden-regression/golden-32-v2.json \
  CLONES org-report --expected-membership scripts/golden-regression/golden-32-v2.membership.json
```

Batched CLI (alternately supply repository IDs to populate the same scratch directory):

```sh
node scripts/golden-regression/replay-org-batched.mjs SCRATCH
node scripts/golden-regression/replay-org-batched.mjs SCRATCH --replay-only --published-v2
```

The batched runner writes `report.json` for the default or
`report.published-v2.json` for the published mode. Reports identify the coverage
policy and its digest independently from the scan receipt contract. Existing
full receipts can be reused only for identical repository/revision, scanner tree,
corpus-byte digest and full-worktree-check version. The policy does not change
scan inputs or retained evidence paths for any existing repo. The default report
still runs a new global join and rechecks pinned evidence using all required receipts.
