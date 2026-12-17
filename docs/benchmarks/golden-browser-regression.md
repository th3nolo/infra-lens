# Golden browser source regression

Two bounded source paths are pinned in [the fixture manifest](../../scripts/golden-regression/browser-cases.json).
The commit/tree and named regular Git blobs are verified before replay. No browser
is built or run, and no GN, DEPS, Python from upstream, or C++ is executed.

- **Chromium → V8:** `Gin` deps → named `//v8` GN chain, plus a separate
  cited `Isolate::Allocate` caller and definition. The other direction has no
  edge in this scope, unsupported view joins and wrong dependency pins do not
  produce paths, and build guards remain unevaluated.
- **Firefox → patched vendored WebRTC:** `WebrtcCallWrapper.cpp` → `Call::Create`,
  with both reviewed `MOZ_WEBRTC_SIGNALING` build trails. A header-search-only
  `MOZ_WEBRTC` declaration cannot create a path. Mozilla’s abbreviated vendor
  base is not a Git object identity or Chromium’s V8 pin.

Strict validation and read-only MCP/CLI parity are part of replay. These are
static witnesses at specific commits, not general C++ symbol resolution,
runtime behavior, exhaustive dependencies, or verification of a particular
configured build. V8 is an explicitly pinned dependency fixture rather than
a promotion of full-repo V8 assessment. The original corpus is unchanged.

Run from the repository root with Git, Node 22, and Python 3:

```sh
inputs="$(mktemp -d)/inputs"
node scripts/golden-regression/fetch-browsers.mjs "$inputs"
node scripts/golden-regression/check-browsers.mjs "$inputs"
```
