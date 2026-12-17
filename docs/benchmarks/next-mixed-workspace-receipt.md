# Next.js: workspace transport scoping receipt

Related: [support matrix #67](https://github.com/th3nolo/infra-lens/issues/67)
and [workspace scoping #94](https://github.com/th3nolo/infra-lens/issues/94).
This is a later receipt, not a correction to the frozen scan baseline.

## Exact inputs

Scanner `9fe7c9b8538f4d10243269d671187ad405bfea2c`, Node 24.24.0. Only
regular files from each pinned GitHub archive were materialized. Each
archived file's Git blob ID was recomputed and matched against the Git tree;
no missing or extra regular files, and no changed bytes. Gitlinks and
symlinks were not materialized. No Next.js commands ran.

| Next.js pin | Git tree | Regular / analyzed | Scan kind | Client links labelled from that kind |
| --- | --- | ---: | --- | --- |
| `d9ec4a4b573994c492a25497fdca4364e5fd5ee8` (v15.3.2) | `2237364f357d6639d2cd5c0f7a001156215c1b44` | 22,443 / 16,916 | `service` | 238 inferred HTTP |
| `a444ebfa293216070100f09a7b18d85ef9a8b3b1` (canary) | `12404fd12ebc15ea57383eae4fa338d5da53d229` | 37,164 / 29,862 | `mcp-server` | 265 inferred JSON-RPC |

The preexisting benchmark may count non-regular entries differently.
Archive scans did not claim a commit in `scanMeta`; the Git checks above
independently identify the inputs.

## What the scans did, and did not, establish

- **Two scoped negative checks on both pins.** The client paths to
  `pkg-next-codemod` and `pkg-next-core` returned `found: true` for the
  inferred graph, with `inferred: true`, no source citation and a reason
  that no client binding was observed. They were labelled HTTP on the
  first pin and JSON-RPC on the second. Read-only stdio MCP returned the
  same result as the CLI for all four queries. The package declarations
  instead identify a [codemod CLI](https://github.com/vercel/next.js/blob/a444ebfa293216070100f09a7b18d85ef9a8b3b1/packages/next-codemod/package.json#L37)
  and a [Rust library](https://github.com/vercel/next.js/blob/a444ebfa293216070100f09a7b18d85ef9a8b3b1/crates/next-core/Cargo.toml#L1-L9).
  The totals enumerate assumptions; we did not independently classify
  all 265 destinations.
- **Positive signals, wrong scope.** At the first pin, the [test proxy](https://github.com/vercel/next.js/blob/d9ec4a4b573994c492a25497fdca4364e5fd5ee8/packages/next/src/experimental/testmode/proxy/server.ts#L18-L23)
  is started by a [Playwright fixture](https://github.com/vercel/next.js/blob/d9ec4a4b573994c492a25497fdca4364e5fd5ee8/packages/next/src/experimental/testmode/playwright/next-worker-fixture.ts#L19-L25).
  Three generated Markdown findings anchor service checks to that test
  proxy. At the second pin, the [SDK declaration](https://github.com/vercel/next.js/blob/a444ebfa293216070100f09a7b18d85ef9a8b3b1/packages/next/package.json#L174)
  is a development dependency. The [Vite template](https://github.com/vercel/next.js/blob/a444ebfa293216070100f09a7b18d85ef9a8b3b1/turbopack/crates/turbopack-create-test-app/src/templates/vite-server.mjs#L38-L39)
  prints a localhost URL but supplies no host to `listen`. Markdown
  calls it loopback/stdio and skips three checks on the basis that it is
  not network-exposed. Neither source ties that bind claim to Next's MCP
  middleware.
- **The actual static positive.** Canary Next [adds middleware under a
  dev configuration flag](https://github.com/vercel/next.js/blob/a444ebfa293216070100f09a7b18d85ef9a8b3b1/packages/next/src/server/dev/hot-reloader-turbopack.ts#L1654-L1659).
  The [handler](https://github.com/vercel/next.js/blob/a444ebfa293216070100f09a7b18d85ef9a8b3b1/packages/next/src/server/mcp/get-mcp-middleware.ts#L17-L31)
  makes an exact, case-sensitive comparison to `/_next/mcp` after stripping
  one trailing slash, and binds the request to a Streamable HTTP
  transport. This is a conditional source declaration, not stdio, a
  runtime request, proof of exposure, or a route on a sibling package.

Portable snapshot verification passed, and Markdown/Studio HTML generated
on both inputs. Strict layout, browser interactions, runtime binds, and
deployed topology were not verified. Surface parity did not validate the
underlying attribution.

## Reproduction

With only the regular files from either pin in `$source`, run from
the pinned Infra Lens checkout. These commands never execute the target.

```sh
node infra-lens/bin/infra-lens.mjs scan "$source" --name next-js --include-excerpts --out next-scan.json
node scripts/verify-snapshot.mjs next-scan.json
node infra-lens/bin/infra-lens.mjs path --spec next-scan.json --from client --to pkg-next-codemod --json
node infra-lens/bin/infra-lens.mjs path --spec next-scan.json --from client --to pkg-next-core --json
node infra-lens/bin/infra-lens.mjs export-md --spec next-scan.json --out next-report.md
node infra-lens/bin/infra-lens.mjs build-ui --spec next-scan.json --out next-studio.html --no-compress
```

For stdio parity call `infra_path` with the same `from` and `to` on
`node infra-lens/bin/infra-lens.mjs mcp --read-only --spec next-scan.json`.
Count detected edges with `from === "client"`, `inferred === true`, and
the exact corresponding `HTTP` or `JSON-RPC` label for each pin.
