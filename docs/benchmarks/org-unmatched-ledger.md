# Organization unmatched-ledger acceptance

Run from the Infra Lens checkout:

```sh
node scripts/golden-regression/check-org-ledger.mjs /path/to/pinned-checkouts
```

Supply seven Git working-tree roots arranged as `owner/repo` under the
input directory. The script declares the exact revisions. It does not fetch,
build, install, or execute code from those checkouts. A missing checkout or a
wrong revision fails the run, except the deliberately unavailable pflag control.
Use clean checkouts to reproduce the same declaration scope.

The regression recomputes each bucket from raw `org.unmatched`, inventory
membership, and `org.edges`, and checks the human, JSON and NDJSON entry points.
With publishers available, the etcd-io witnesses for
`go.etcd.io/bbolt`, `go.etcd.io/raft/v3`, and `go.etcd.io/gofail` move from
unknown to exact joins; a resolved declaration is not an unmatched candidate.
The suite also compares pflag as external, inventoried but unavailable, and
scanned, and checks explicit zero counts on pflag alone. A separate synthetic
unit fixture exercises ambiguous publisher candidates.

Observed at `404dc6cb85e68ca74d316294387b3c0ab6f21e46`:

| Scenario | Unmatched raw rows | Known external edges / sites | Inventory destination not scanned edges / sites |
| --- | ---: | ---: | ---: |
| etcd only | 270 | 226 / 435 | 0 / 0 |
| etcd, Raft, bbolt | 292 | 270 / 479 | 0 / 0 |
| etcd, Raft, bbolt, gofail | 289 | 271 / 480 | 0 / 0 |
| Caddy and Cobra | 44 | 103 / 105 | 0 / 0 |
| Caddy and Cobra, pflag unavailable | 45 | 101 / 103 | 2 / 2 |
| Caddy, Cobra, pflag | 44 | 101 / 103 | 0 / 0 |
| pflag only | 0 | 0 / 0 | 0 / 0 |

The unavailable control adds one failed scan to 44 unresolved declarations.
The complete etcd-io inventory leaves 36 local replacements and 253 other
unresolved declarations. Its zero candidate count does not mean zero unknowns.
The counts above describe seven distinct pinned repositories in purpose-built
inventories. They do not reproduce or replace the historical eleven inventories,
97 checkouts, or 15,026 declarations reported in issue #131. Counts are recorded
for audit, not locked in as targets when a future resolver gains coverage.
