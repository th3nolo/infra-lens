# Mixed-workspace transport scoping on Next.js

This records the follow-up to [#94](https://github.com/th3nolo/infra-lens/issues/94).
The [earlier receipt](next-mixed-workspace-receipt.md) and the frozen baseline are unchanged.

| Input pinned by Git | Regular blobs verified | Previous inferred client protocol edges | Corrected result |
| --- | ---: | --- | --- |
| Next.js v15.3.2 `d9ec4a4b573994c492a25497fdca4364e5fd5ee8` | 22,443 | 238 HTTP | One scoped HTTP edge to Next, based on `packages/next/src/server/lib/start-server.ts:183`. The Playwright test proxy is separate auxiliary source evidence. |
| Next.js canary `a444ebfa293216070100f09a7b18d85ef9a8b3b1` | 37,164 | 265 JSON-RPC | No general JSON-RPC fan-out. One scoped HTTP edge to Next, based on `packages/next/src/server/lib/start-server.ts:370`. |

The fixture archive bytes were independently hashed as Git blobs and compared
to each complete regular-file tree. The CLI and read-only stdio MCP agree that
neither the codemod CLI nor the Rust library has an observed client path in
this snapshot; both still appear in inventory. Both snapshots pass portable
verification and generate Markdown and Studio HTML. No Next.js build, install
or runtime request was used. Browser interactions and deployment reachability
were not measured for these scans.

Canary retains the exact, case-sensitive `/_next/mcp` path comparison at
`packages/next/src/server/mcp/get-mcp-middleware.ts:18`, the Streamable
HTTP transport at line 22, and the conditional dev wiring at
`packages/next/src/server/dev/hot-reloader-turbopack.ts:1654`. This is a
bounded recognizer for that source shape. It does not evaluate the feature
flag, establish a host bind, or prove availability in a deployed application.
The internal trace server remains auxiliary evidence. The separate
`@next/mcp` library's handler constructor is recorded without a listener or
deployment claim. No client edges inherit a network protocol from those
sources just because they are in the same repository.

The FastAPI corpus fixture at `a79cf1cd4c4b3884b24a9361844726736ae423fb`
retains its inferred three-hop client-to-PostgreSQL path. It now passes
through the backend rather than the larger frontend. The backend service
declares the database URL and its own Traefik router in `compose.yml`;
`backend/pyproject.toml` also declares Psycopg. These are source signals,
not evidence that the proxy or database was reached at runtime.
