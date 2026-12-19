# Upgrade baseline coverage at the Golden v2 pins

These are the 32 [frozen revisions](../golden-regression/golden-32-v2.json).
The mechanism column names entries verified in each pinned Git root. A file's
presence does not establish its active version or even its use. The ecosystem
column is illustrative for mixed trees. This table tracks historical upgrade
evaluation separately from the Golden relationship scores. It changes no labels.

| Repository | Commit prefix | Ecosystems | Selected root evidence | Upgrade coverage and reason |
| --- | --- | --- | --- | --- |
| torvalds/linux | 93204efc9 | C, kernel build | Kbuild, Kconfig | Unsupported multi-configuration build |
| chromium/chromium | 0e373515f | C++, JS | DEPS, BUILD.gn, .gitmodules | Unsupported provisioning and toolchain policy |
| mozilla-firefox/firefox | 47997181c | C++, Rust, JS | moz.build, Cargo.lock, package.json | Missing mixed-build release policy |
| odoo/odoo | 584274055 | Python | requirements.txt, setup.py | Unsupported Python environment selection |
| gcc-mirror/gcc | 4002adbb3 | C, C++ | configure.ac, Makefile.in | Unsupported bootstrap stages |
| freebsd/freebsd-src | 4311b71f9 | C, C++ | Makefile.inc1, contrib | Unsupported system and vendored toolchain mapping |
| vercel/next.js | e15fac06a | JS, TS, Rust | .node-version, pnpm-lock.yaml, rust-toolchain.toml | Missing independent policy for each root |
| microsoft/TypeScript | 936387e23 | TS, Go | package.json, package-lock.json, go.work | Missing cross-workspace request and receipts |
| plotly/plotly.js | 3e00ab777 | JS, Composer metadata | .nvmrc, package-lock.json, composer.json | Unsupported Node and Composer semantics |
| nodejs/node | b9f9078f0 | JS, C++ | configure, BUILD.gn, Makefile | Unsupported runtime producer build |
| DefinitelyTyped/DefinitelyTyped | f69ec70a4 | TS | package.json | Unsupported version and peer ranges |
| llvm/llvm-project | e1a7df163 | C++, Python | llvm, pyproject.toml | Missing build target and release constraints |
| openjdk/jdk | b6ed51008 | Java, native | configure, make | Unsupported bootstrap JDK policy |
| BabylonJS/Babylon.js | 4d9162c57 | TS, JS | tsconfig.json, package-lock.json | Unsupported npm resolution |
| arangodb/arangodb | 5f06cc179 | C++ | CMakePresets.json, .gitmodules | Unsupported preset and submodule combination |
| elastic/kibana | 008ef8ba0 | TS, JS | .nvmrc, pnpm-lock.yaml | Unsupported Node and lockfile semantics |
| tensorflow/tensorflow | 9c2290da7 | C++, Python | MODULE.bazel, WORKSPACE | Unsupported Bazel toolchain selection |
| microsoft/vscode | 452dc041c | TS, JS | .nvmrc, package.json, pnpm-lock.yaml | Exercised unsupported Node control only |
| godotengine/godot | a7f39f70e | C++, Python | SConstruct, pyproject.toml | Unsupported platform selection |
| rust-lang/rust | 70768175a | Rust, native | Cargo.toml, Cargo.lock, .gitmodules | Unsupported compiler bootstrap stages |
| pytorch/pytorch | 27a9873dd | Python, C++ | .gitmodules, CMakeLists.txt, pyproject.toml | Missing platform and SDK constraints |
| ollama/ollama | f15458bf6 | Go, native | go.mod, CMakePresets.json | Missing historical branch and native policy |
| huggingface/transformers | 009fb874d | Python | setup.py, pyproject.toml | Unsupported optional requirements |
| ggml-org/llama.cpp | e5d71b589 | C++, Python | CMakePresets.json, pyproject.toml | Unsupported build profiles |
| ray-project/ray | a41ed9016 | Python, native | WORKSPACE, pyproject.toml | Missing build environment mapping |
| vllm-project/vllm | e35ab4117 | Python, Rust, C++ | rust-toolchain.toml, CMakeLists.txt, pyproject.toml | Missing multi-toolchain policy |
| redis/redis | 41eb2cb37 | C | Makefile | Unsupported build flags |
| etcd-io/etcd | 2288f7472 | Go | go.mod, go.work, .go-version | Historical fixture only, different commits |
| ClickHouse/ClickHouse | 5fd3ae8e7 | C++ | CMakeLists.txt, .gitmodules | Missing toolchain and fork constraints |
| duckdb/duckdb | 7a68f0475 | C++ | CMakeLists.txt, third_party | Missing vendored-source policy |
| pingcap/tidb | e237fcccf | Go, Bazel | go.mod, MODULE.bazel | Missing release and build policy |
| cockroachdb/cockroach | 11147ab57 | Go, JS, Bazel | go.mod, .node-version, WORKSPACE | Missing multi-root release policy |

“Missing” describes the evidence supplied to this baseline. “Unsupported”
describes the limits of this evaluator. Neither implies a clean upgrade. At
these exact pins the only executed upgrade control is the intentionally
unsupported Node request. Go and Rust use independent historical snapshots.
A future PHP case needs an actual Composer project and pinned resolution
evidence. A Python manifest or the presence of composer.json alone cannot
satisfy that requirement.
