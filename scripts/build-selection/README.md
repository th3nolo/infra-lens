# Build selection evidence v1

This standalone, offline replay answers a scoped question about **one source at
one revision, one effective configuration and a set of requested outputs**.
It adds no product command or MCP tool. It never runs upstream build logic.

## Replay

From the Infra Lens repository root with Node 20 or newer, run

```sh
node scripts/build-selection/replay.mjs
node --test scripts/build-selection/selection.test.mjs
```

The default replay uses the recorded excerpts in `witnesses.json`. For an
independent check against existing local Git stores, set `SELECTION_LINUX_ROOT`
to the pinned kernel store and `SELECTION_OSS_ROOT` to the combined OSS store.
Both bare repositories and checkout roots work. The verifier reads commits,
trees, regular-file blobs and exact spans through the existing offline helpers.

```sh
node scripts/build-selection/replay.mjs --verify "$SELECTION_LINUX_ROOT" "$SELECTION_OSS_ROOT"
node --test scripts/build-selection/selection.test.mjs
```

Without those variables the Git verification test skips. The other tests use
the recorded excerpts. No fetching, compilation or package installation occurs.

## Reviewed scope

| Source | Static projection and limit |
| --- | --- |
| [Linux](https://github.com/torvalds/linux/tree/adc218676eef25575469234709c2d87185ca223a) | One `virt/kvm/kvm_main.c` blob, the including directory's default `KVM` binding, shared member list and both x86 gates. The equal effective `y/y`, `m/m` and disabled pairs exercise built-in, module and excluded routes. Partial capture and unresolved overrides remain unknown. |
| [ripgrep](https://github.com/BurntSushi/ripgrep/tree/3e85c6c148fdce38a99ceeb9d2780dc7b03b4a4f) | The `matcher.rs` library path to `rg` uses effective per-unit PCRE2 facts. The workspace can select the library separately. A separate test root needs explicit closed unit membership for exclusion. Debian metadata is a package declaration only. |
| [SQLite](https://github.com/sqlite/sqlite/tree/2f98790dd224128726c92a5771334d50fbab5f3a) | The `src/date.c` route through generated `sqlite3.c` is unsupported. An archive receipt alone cannot establish which generator inputs were used. |

All effective configurations here are **synthetic**. The source locations are
real, independently pinned declarations. The examples assert no Kconfig
legality, actual Cargo resolution, artifact retention, packaging or shipment.
They model only the stated paths. The kernel composite is logical and the
final file names are inferred by convention. Other build families have no
adapter here. Golden labels, membership and scoring are unchanged.

## Contract

`node scripts/build-selection/replay.mjs --stdin` evaluates one normalized JSON
request using the same `evaluate` function. See the types in `selection.mjs`
and `receipts.mjs`. To inspect one request without any additional tools, run

```sh
node --input-type=module -e 'import {examples} from "./scripts/build-selection/fixtures.mjs"; console.log(JSON.stringify(examples()["linux-module"], null, 2))'
```

Each input declares the adapter/version, source pin, platform, facts, requested
targets and at most one closed route per target. Evidence inherits the source
repository and revision. Each span has a Git blob ID, inclusive one-based lines
and the exact excerpt. Steps carry declared or inferred provenance and a
conjunction of finite-domain predicates. An absent or unmodeled fact has null
truth. Exclusion requires complete configuration and route coverage. A union
can be selected with incomplete coverage. Excluding a union requires excluding
every requested target.

`configDigest` is SHA-256 over compact UTF-8 JSON of `{config, targets}` with
recursively sorted keys and sorted target names. The adapter supplies an
independent build expectation. Every normalized receipt must match the
repository, revision, file, source blob, configuration digest, platform, target,
build UID, artifact digest and origin. Compile and link bind the same object
digest. Package and shipment bind the same package digest. Supply lowercase
SHA-256 digests and a location for each receipt. Captured configuration also
requires a capture digest.

The four stage records remain independently inspectable. `sourceIn` requires a
continuous positive chain up to the requested boundary. A link discard prevents
source attribution even if the binary was packaged. Conflicting proofs cannot
establish membership. Synthetic receipts produce only simulated results.

The caller of the normalized interface is responsible for authenticating
captures and extracting their claims. The evaluator checks consistency and
identity. It does not authenticate raw build logs, resolve arbitrary Make or
Cargo inputs, read receipt locations, or infer runtime execution. Tests of the
captured branch use test doubles. Real capture adapters and generator provenance
remain future work.
