# Organization dependency smoke test: org-public-v1

This versioned smoke test exercises the organization-scan and acceptance
contracts from [#116](https://github.com/th3nolo/infra-lens/issues/116) and
[#117](https://github.com/th3nolo/infra-lens/issues/117). The original
December 18 corpus was not available. Equal case counts do not make this
a reproduction of that assessment. This input cannot satisfy the historical
acceptance gate in [#140](https://github.com/th3nolo/infra-lens/issues/140).

The [pinned inventory and labels](org-public-v1.json) cover 12 public
checkouts in two ecosystems: etcd and Caddy's Go dependency families,
and Express's npm dependency family. Labels came from pinned source
manifest lines and destination package identities, not scanner output.
The seven negative pairs are scoped to direct declarations and include
reversed directions and nearby repositories in the same dependency family.
A clear negative does not establish a global or runtime absence.

## Replay without GitHub Actions

Supply clean, detached checkouts under `<clones>/<owner>/<repo>` at the exact
commits listed in the JSON. Shallow clones are sufficient. Skip the
`referenceOnly` entry: it pins the context for pending source cases, is
never scanned even if present locally, and cannot appear in a measured
relationship or negative. Fetching and installing dependencies are not part
of the checker.

```sh
node scripts/golden-regression/check-org.mjs \
  scripts/golden-regression/org-public-v1.json <clones> <output-prefix>
```

The command runs one organization scan and writes `<output-prefix>.json`
and `<output-prefix>.md`. The expected result is **14/14 measured joins,
0/7 negative hits, 2 pending, and zero invalid citations**, with 12
verified repository pins. The two Chromium declarations are marked pending
for this manifest-only organization replay; the Chromium-to-V8 source
witness is covered separately by the [browser Golden](browser-cases.json).
The [pinned Chromium DEPS](https://github.com/chromium/chromium/blob/76fa3c1782406c63308c70b54f228fd39c7aaa71/DEPS)
documents the V8 and ANGLE references. Pending does not mean a failed test
or an implementation claim.

The checker reads citation bytes from Git, not working-tree evidence,
and requires both in-set endpoints to have scanned at their exact pins.
It verifies publisher citations when the join uses local package identity.
A missing or wrong checkout is not a valid negative. A missed measurable
join, negative hit, or invalid citation fails the run. Extra edges with valid
citations are reported separately for review; their presence is not an
assertion that they are runtime edges or that all their semantics were labeled.
No manual identity map, dependency installation, or target code execution is
needed for these cases.
