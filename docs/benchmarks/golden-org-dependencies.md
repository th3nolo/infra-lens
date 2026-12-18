# Golden organization dependency acceptance

Run against existing **clean local Git worktrees**, at the exact revisions
specified by the labeled corpus. This never fetches repos or installs packages.

```sh
node scripts/golden-regression/check-org.mjs corpus.json /path/to/clones /path/to/org-report
```

Outputs: `org-report.json` and `org-report.md`. Exit `0` means every
measurable positive was found, no negatives were found and all emitted edge
citations resolved at the pinned revision. Exit `1` is a failed check; exit
`2` is an input or execution error. Unexpected edges with valid citations are
listed for review, not declared correct by the harness and not scored.

The corpus is a JSON object with:
- `version: 1`.
- `repositories`: array of `{ repo: "owner/name", revision: "<full Git commit>" }`.
  A checkout lives under `<clone-directory>/owner/name` by default. Set the
  optional `checkout` relative path to use a differently named checkout.
- `relations`: array of `{ id, from, to, kind, file, line?, text?, version?, match? }`.
  The default match requires the exact repository ID. An explicit
  `match: "upstream"` allows a recorded upstream, and `match: "org"` allows
  an explicit expected destination owner. A row with `pending: "<reason>"`
  is listed but not scored; it may omit the evidence fields.
- `negatives`: array of directed `{ id, from, to, kind? }` pairs. Expected absences are scoped
  to `kind: "manifest"`; an unspecified kind can flag a hit but cannot prove
  absence. Both pinned endpoints must have nonempty observed dependency
  manifests. This is scoped observation, not exhaustiveness or proof of no
  runtime dependency. The checker uses the same destination identity matching as for
  positives; document intentionally unmeasured controls with `pending`.
- Optional `dependencyMap`: operator-supplied identity mappings forwarded to
  the organization scanner; the labeled cases remain separate from this map.

The harness calls the real `scan-org` CLI, then reads source blobs from Git
independently of the scanner. It validates all reported sites, not just the
site that matches a positive. Line numbers are one-based. If the evidence is a
directory rather than a line, the exact directory must exist as a Git tree in
the pinned commit. Successful validation establishes static declaration
evidence, not runtime behavior or compatibility with a destination's checkout.

The existing OSS scan corpus and source-level golden regressions are separate.
A fixture result does not establish the historical #117 target of 14 measurable
relations, 2 pending Chromium cases and 7 negatives.

A smaller checked-in [etcd smoke corpus](../../scripts/golden-regression/org-etcd-smoke.json)
uses three pinned local checkouts. Run it with the same command and a checkout
root containing `etcd-io/etcd`, `etcd-io/raft` and `etcd-io/bbolt`. The two positive
declarations and one explicitly pending negative are not the historical 16-relation/7-negative
acceptance corpus.

When a positive names a destination also listed in `repositories`, the checker
requires a joined (`inSet: true`) edge and both endpoints scanned at their pinned
commits. A source declaration alone is not enough. Positives naming unlisted
destinations can still measure a declaration without a destination checkout.
A negative with an unavailable corpus-listed endpoint is not evaluated, not
counted as clear.

The separate [publisher-manifest smoke corpus](../../scripts/golden-regression/org-etcd-publishers.json)
checks four etcd-family relations without a custom map. Use pinned local clones
under `etcd-io/`, as for the smaller etcd smoke. Both the consumer citation and
any publisher-manifest citation are independently checked at their pinned
revisions. Neither small corpus is the original full organization dataset.

## Reproducible public acceptance

[org-public-v1](../../scripts/golden-regression/org-public-v1.md) is a new,
pinned replacement corpus for current organization-scan acceptance. It is
not the historical inventory above. See also the separate
[projection suite](../../scripts/golden-regression/org-projection-v1.md) and
[unmatched-ledger suite](org-unmatched-ledger.md).

## Frozen membership gate

`org-public-v1.json` is a smoke test, not the original 32-repository Golden.
A pass on that file never verifies historical membership.

For an acceptance run, set `"scope": "acceptance"` in the observed corpus
and pass a separate, reviewed membership file:

```sh
node scripts/golden-regression/check-org.mjs corpus.json clones org-report \
  --expected-membership /trusted/frozen-org-membership.json
```

The membership file uses `version: 1`, `corpusId` (the corpus `id`), and
`repositories`, `relations`, `negatives` arrays in the corpus row format.
Freeze it from independently verified evidence, not from the candidate's
output. Commit pins and reference-only flags, relation IDs and endpoints,
expected kind/match/evidence and pending status, and negative IDs and
endpoints/kind must agree exactly. Omitted, swapped, or extra rows are
rejected even if the counts agree. Pending rows retain their expected
match level, and at least one org/upstream match must actually be verified.
The original membership file was not recovered; this mode prepares the
check but does not recreate the historical result.
