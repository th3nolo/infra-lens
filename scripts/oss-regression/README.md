# Production assessment regression suite

Run `pnpm run test:oss` from the repository root with Node.js 20+ and Git. The first run fetches 16 pinned commits into the ignored, bare Git repository at `.infra-lens/oss-objects`. Use `pnpm run test:oss:offline` to reuse those objects. Missing pins, mismatched trees and failed source verification fail the run.

[CI](../../.github/workflows/ci.yml) fetches and tests in separate steps on pull requests to `main` and pushes to `main`. The runner reads regular Git blobs, checks their IDs, and materializes a fresh directory for each project. It skips symlinks, submodules and checkout filters. It never builds, installs or runs a scanned project. The 16 inputs contain 22,671 regular files. The scanner analyzed 12,033 and recorded the remaining files in each scan’s coverage.

Each project also runs through [snapshot verification](../../infra-lens/README.md#review-a-snapshot-offline) twice, once with source excerpts and once in evidence-only mode.

## Matched comparison

The baseline is [bd25be4](https://github.com/th3nolo/infra-lens/commit/bd25be45155b7620997720c2cd282dd17e02dcf6). Both columns use the same source trees and plans. **Raw** covers every observation in the repository. **Actions** covers only the work for the service or local role in the second column. The default service plan assumes private access and permits planned downtime.

| Pinned source | Selected use | Raw before → after | Actions before → after | What the test protects |
| --- | --- | ---: | ---: | --- |
| [Full Stack FastAPI Template](https://github.com/fastapi/full-stack-fastapi-template/tree/a79cf1cd4c4b3884b24a9361844726736ae423fb) | Backend | 3 → 3 | 3 → 3 | Tracing stays conditional. The pull-request build targets the selected image. |
| [Uptime Kuma](https://github.com/louislam/uptime-kuma/tree/43ee942d84296e34a64399821987b7abe77d9356) | Server | 10 → 10 | 3 → 3 | An imported limiter still needs a route check. A scheduled build leaves PR coverage open. |
| [Google Online Boutique](https://github.com/GoogleCloudPlatform/microservices-demo/tree/bf5eb8237cf98aa42c3c94fd331c038738843646) | Go frontend | 7 → 8 | 3 → 2 | Three more gRPC services are visible. The frontend keeps its conditional tracing check and drops the unsupported rate finding. |
| [Awesome Compose](https://github.com/docker/awesome-compose/tree/2fee7d3e736cd8a6576bdbc8ac8b85508b5f5959) | React / Express / MongoDB backend | 42 → 36 | 4 → 4 | All 19 entries remain. Six Go and .NET rate checks are skipped. The selected Express entry keeps its own checks. |
| [Go Ethereum](https://github.com/ethereum/go-ethereum/tree/e75934e8178cf0f1d16b3713b59b6b324eb2e728) | Execution client | 28 → 5 | 3 → 3 | The 20 libsecp256k1 prompts leave the product count. RPC serving replaces pprof as the service signal. LevelDB, Pebble, batch limits and the DNS limiter have separate citations. |
| [Flask](https://github.com/pallets/flask/tree/49943b5a94413a530761350f04e896f76e8d620e) | Library | 3 → 0 | 0 → 0 | A documented import example no longer overrides the declared CLI. |
| [Express](https://github.com/expressjs/express/tree/43fca52d28a422c8be48fd489cbd4f2d6152bab6) | Library | 3 → 3 | 0 → 0 | The development-only Redis connector stays out of the graph. |
| [ripgrep](https://github.com/BurntSushi/ripgrep/tree/3e85c6c148fdce38a99ceeb9d2780dc7b03b4a4f) | Local CLI | 0 → 0 | 0 → 0 | No service work for a local command. |
| [Caddy](https://github.com/caddyserver/caddy/tree/23ef0d17ecbf79da414e48e2918886d4d1356d34) | Server | 3 → 2 | 2 → 2 | The HTTP serving call replaces a framework import. Two administrative listeners remain separate. |
| [Prometheus](https://github.com/prometheus/prometheus/tree/4c7f3f7a5141e879144af2e08935410c06e6308a) | Server | 1 → 3 | 2 → 3 | The HTTP serving call changes the scan from library to service. The deployment definition needs verification. |
| [etcd](https://github.com/etcd-io/etcd/tree/83327da60caa05f3cb88ee20d11f3068b8f0ad02) | Server | 3 → 4 | 2 → 2 | HTTP and gRPC calls are visible alongside separate metrics endpoints. The storage backend opens bbolt. |
| [MinIO](https://github.com/minio/minio/tree/7aac2a2c5b7c882e68c1ce017d8256be2feea27f) | Server | 4 → 3 | 3 → 3 | The embedded HTTP server replaces a manifest fallback. A bandwidth limiter leaves API request coverage unknown. |
| [SQLite](https://github.com/sqlite/sqlite/tree/2f98790dd224128726c92a5771334d50fbab5f3a) | Library entry | 693 → 693 | 0 → 0 | 693 native observations stay available for a separate artifact review. |
| [Django](https://github.com/django/django/tree/7045038d1c888baf7efa694770e04b04fbfbce6b) | Library | 7 → 7 | 0 → 0 | Service heuristics on the framework do not turn into deployment actions for its consumer. |
| [NGINX](https://github.com/nginx/nginx/tree/8e0218bdefd627c6fee59a17ae58d1cc27ebf1b5) | Proxy | 5 → 4 | 4 → 3 | The C entry skips the unsupported rate rule. The header and tracing checks remain. |
| [Redis](https://github.com/redis/redis/tree/3265c9f52ca35a0a8c8198073be947fb81a01b2a) | Server and Noble build environment | 344 → 318 | 2 → 2 | Vendored hiredis is inventoried separately. The service plan retains the entry and build checks. The scanner still infers a library from C and Makefile evidence. |
| **Total** | | **1,156 → 1,099** | **31 → 30** | |

Geth reports Go + C. All 39 JavaScript assets remain in the analyzed inventory. The inventory also includes 66 vendored scripts from Django and six from Prometheus. Geth now has 204 Go packages and 1,396 local import relationships. Its five observations cover deployment, image builds and tracing at three identified serving paths. The CLI and report keep product findings separate from vendored libraries. NGINX has two project-wide searches without a source trigger. The regression suite requires both to remain unverified and checks all supplied citations.

Of the current 1,099 observations, 1,065 fall outside the selected scopes and 10 are inapplicable to consumer roles. The remaining 24 observations plus six startup-path verifications give 30 actions. In particular, selecting a program’s main file does not prove that a separately detected listener serves that program. The SQLite case selects the library entry at `src/main.c`. The Redis case deliberately includes `docker/Dockerfile.noble` as a build environment. The operator still has to identify the production artifact.

## Deployment decisions

| Assumptions for 11 services | Verify before → after | Harden | Block | Defect | Total before → after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Private, downtime allowed | 26 → 25 | 5 | 0 | 0 | 31 → 30 |
| Public, must survive host loss, fallback unknown | 37 → 36 | 5 | 0 | 0 | 42 → 41 |
| Same requirement, one host and explicitly no fallback | 26 → 25 | 5 | 11 | 0 | 42 → 41 |

The four library consumers and local CLI have zero service actions in every row. The [single-host example](../../infra-lens/examples/example-design.yaml) supplies hypothetical design evidence. A blocker means the proposed design contradicts the availability requirement. A static scan cannot establish runtime availability, traffic controls, durability or recovery.

## Evidence checks

- Geth’s serving call at `node/rpcstack.go:168` is separate from debug and metrics listeners. The storage backends open LevelDB and Pebble. The DNS limiter and RPC batch caps leave request-rate enforcement unverified.
- etcd opens bbolt in its server component. The suite also checks its gRPC and HTTP paths, Caddy’s administrative endpoints and MinIO’s bandwidth limiter. Engine imports, open calls and effective runtime configuration have different meanings.
- The scanner reads CODEOWNERS for Online Boutique, Awesome Compose, Go Ethereum and Prometheus. The suite checks 21, 0, 14 and 25 matched nodes respectively, plus the complete proxy URL in Awesome Compose and development-only dependency exclusions in Uptime Kuma and Express.
- The CLI, MCP, Markdown, checklists and tickets must agree on the selected actions. No fixture establishes an upstream defect, provider quote, measured capacity or verified operational step from source alone.

## Updating a case

1. Review the full upstream commit and tree IDs in [corpus.json](corpus.json). Check the program, component and build artifact against that source. Pin both IDs together.
2. Measure `baseline.raw` and `baseline.actions` with the baseline scanner on the same regular files and profiles. The first eight records also retain `originalRaw` from [65aa82d](https://github.com/th3nolo/infra-lens/commit/65aa82d87f38e7278df4c8492c2e6f63106e1254) for historical comparison. CI reads the frozen baseline and recomputes the current results.
3. Inspect changed rules, source locations, ownership, keys and decisions. Explain every intentional difference in the pull request. Update the expected rules and selected actions, the aggregate assertions and this table. Keep baseline measurements fixed for unchanged inputs.
4. Rerun both commands. Review examples with identical counts as well. A changed source or recommendation can matter even if the total stays flat.
