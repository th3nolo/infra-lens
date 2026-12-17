# Golden source regression

[The original 52-target register](./real-repository-baseline.json) is the pinned
corpus, not a manifest of already verified relationships. It records 50
public snapshots scanned at one Infra Lens revision; Google Piper and Microsoft
Windows were unavailable. Neither a public surrogate nor a successful scan
changes an unavailable target to verified. The historical register is unchanged;
this lane reads it and checks that every executable case uses its pinned commit.

The existing 16-project OSS regression workflow still checks broader scanner,
evidence, and deployment decisions. This separate lane adds smaller, explicit
relationships that can fail when an unrelated scanner change widens support:

| Case | Positive | Negative |
| --- | --- | --- |
| Linux Kbuild | The x86 KVM include/default chain resolves to `virt/kvm/kvm_main.c`, with the declared source and exact definitions. | No reverse path in the witnessed source slice. |
| Odoo addon | `sale_management → sale`, exact manifest line and excerpt, and strict validation with excerpts enabled. | No reverse dependency in the two-manifest slice. |
| LLVM CMake and CI | libc++ runtime source stays first-party and Compose is attributed to the exact CI build workflow. Strict validation passes. | A known vendor source stays outside product analysis; CI Compose is not a deployment and LLVM stays a library. |
| etcd organization | Four exact package import edges from the pinned etcd server module to the declared Raft/bbolt releases. Both caller and definition also have separate, pinned source spot checks. | Removing an expected package snapshot yields `missing-pinned-version`, with no edge. |

Linux and Odoo also require CLI and read-only MCP to agree on directed paths and
the impact of changing a dependency. Fetching a fixture is not a pass: the lane
checks tree or blob identities again before use and rejects mutations. The Go
spot checks do not imply that the import resolver can identify or enumerate
calls. Import selection at build time, transitive or exhaustive relationships,
runtime traffic and deployment behavior are out of scope.

To run from the repository root with Git and Node 22:

```sh
inputs="$(mktemp -d)/inputs"
node scripts/golden-regression/fetch.mjs "$inputs"
node scripts/golden-regression/check.mjs "$inputs"
```

Fetch obtains 18 Linux/Odoo/LLVM Git blobs and three small Go Git object stores.
For the 18 named files it fetches blobless commit trees and batches exact
reachable blob IDs over Git, with no per-file raw HTTP requests or fallback.
Only reviewed regular-file paths and matching content are admitted. Transient
transport failures get a bounded retry; access and integrity failures stop.
It never checks out, installs, builds, or runs upstream material. The replay is
separate and uses only those local inputs. A missing fixture or failed assertion
fails the job; there is no waiver for unavailable executable inputs. The private
corpus rows are tracked but not queued for download.

To expand the lane, add a case with an immutable upstream revision, a concrete
relationship type and direction, independently identifiable source locations,
and a counterexample that remains false or unresolved. Keep heavy full-repo
runs and browser/C++/mixed-monorepo promotion explicit: this lane does not turn
TypeScript, Rust, PHP, Chromium/V8, Firefox/WebRTC, or other listed corpus
targets into newly verified relationships merely because they are registered.
