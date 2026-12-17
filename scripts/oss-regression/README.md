# Production assessment regression suite

Run `pnpm run test:oss` from the repository root with Node.js 20+ and Git. The first run fetches eight pinned commits from GitHub into the ignored, bare Git repository at `.infra-lens/oss-objects`. Reuse the objects with `pnpm run test:oss:offline`. Missing pins, mismatched trees and failed source verification fail the run.

The [CI workflow](../../.github/workflows/ci.yml) runs the fetch and test commands separately on pull requests to `main` and pushes to `main`. The job summary shows each project's results. No application dependencies, services, build scripts, workflow steps or containers from the scanned projects run.

## Matched comparison

The baseline column records the scan at [65aa82d](https://github.com/th3nolo/infra-lens/commit/65aa82d87f38e7278df4c8492c2e6f63106e1254). CI scans the same inputs with the current code. The two raw columns cover the entire repository. The action column covers the selected use with planned downtime accepted for services.

| Pinned project | Selected use | Baseline raw | P0 raw | Actions | What the test protects |
| --- | --- | ---: | ---: | ---: | --- |
| [Full Stack FastAPI Template](https://github.com/fastapi/full-stack-fastapi-template/tree/a79cf1cd4c4b3884b24a9361844726736ae423fb) | Backend | 3 | 3 | 3 | Image build recognized on pull requests, tracing remains conditional. |
| [Uptime Kuma](https://github.com/louislam/uptime-kuma/tree/43ee942d84296e34a64399821987b7abe77d9356) | Server | 2 | 10 | 3 | The limiter declaration and the workflow name alone establish neither route coverage nor a pull-request build. |
| [Google Online Boutique](https://github.com/GoogleCloudPlatform/microservices-demo/tree/bf5eb8237cf98aa42c3c94fd331c038738843646) | Go frontend | 1 | 7 | 3 | The guard, startup call and tracing provider stay linked. |
| [Awesome Compose](https://github.com/docker/awesome-compose/tree/2fee7d3e736cd8a6576bdbc8ac8b85508b5f5959) | React / Express / MongoDB backend | 6 | 42 | 4 | 38 observations fall outside the selected service. |
| [Go Ethereum](https://github.com/ethereum/go-ethereum/tree/e75934e8178cf0f1d16b3713b59b6b324eb2e728) | Execution client | 22 | 28 | 3 | Delegated packaging and the startup path still need verification. |
| [Flask](https://github.com/pallets/flask/tree/49943b5a94413a530761350f04e896f76e8d620e) | Library | 3 | 3 | 0 | Deployment belongs to the consuming application. |
| [Express](https://github.com/expressjs/express/tree/43fca52d28a422c8be48fd489cbd4f2d6152bab6) | Library | 3 | 3 | 0 | Deployment belongs to the consuming application. |
| [ripgrep](https://github.com/BurntSushi/ripgrep/tree/3e85c6c148fdce38a99ceeb9d2780dc7b03b4a4f) | Local CLI | 0 | 0 | 0 | No deployed service was selected. |
| **Total** | | **40** | **96** | **16** | |

The P0 scanner attributes controls per entry point and recognizes additional build definitions. For example, Awesome Compose has 19 candidate listeners. The 96 observations include 75 outside the selected scopes and six set aside for library users. The remaining 15 plus one operator check for the Geth startup path give 16 actions.

The scanner also reads `.github/CODEOWNERS` in Online Boutique, Awesome Compose and Go Ethereum. That adds one analyzed file per project. The suite checks that 14, 0 and 16 nodes respectively have a matching contact. It also checks the full Nginx proxy URL in Awesome Compose and excludes development-only drivers from the Uptime Kuma and Express graphs.

| Assumptions for the five services | Verify | Harden | Block | Total actions |
| --- | ---: | ---: | ---: | ---: |
| Private, planned downtime allowed | 12 | 4 | 0 | 16 |
| Public, must survive host loss, fallback unknown | 17 | 4 | 0 | 21 |
| Same requirement, one host and explicitly no fallback | 12 | 4 | 5 | 21 |

The [single-host example](../../infra-lens/examples/example-design.yaml) supplies hypothetical design evidence. A blocker means the proposed design contradicts the stated requirement. A static scan cannot establish runtime availability.

The suite also checks the exported work for each use. Verification and hardening stay with the operator, including a requirement that blocks a proposed design. No example in this corpus demonstrates an upstream defect. Source scans alone establish no provider quote, capacity tier, observed benchmark or verified operational step. The authored fixtures under `infra-lens/test/` exercise those additional inputs.

## How to change a case

1. Review the upstream commit and tree in [corpus.json](corpus.json). When changing a pin, record the new full commit ID and its tree ID together. Reproduce the baseline with the original scanner on the same regular files before updating `before`.
2. The runner reads Git blobs into fresh temporary folders without checkout filters or submodules. It verifies the tree, blob IDs and regular-file counts. The original corpus contains 5,268 regular files. Five symlinks and two submodules stay outside the scan. The Git pins belong to the harness. The scanner sees a plain source directory.
3. Compare the affected rules, source locations, ownership and decisions. Explain any intentional change in the pull request and update only the relevant expectations, totals and this table. Keep the baseline fixed for an unchanged input.
4. Rerun both commands. A changed count warrants inspection even when the total decreases. The suite also checks cases where totals stay flat while the evidence or recommendation changes.
