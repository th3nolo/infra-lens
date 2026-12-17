# Ollama's declared llama.cpp source

The reviewed Ollama snapshot is `24ed2931`. Its `LLAMA_CPP_VERSION:1` declares
`b13269`; `llama/server/CMakeLists.txt:112–113,178–185` reads that file and
declares the upstream FetchContent default. The reviewed upstream tag peels to
`467be7e2`. The standalone llama.cpp corpus row is `0c93da0d`, which is **not**
the dependency Ollama declares here.

The offline check verifies the source commit, path/blob identities, reviewed
line anchors, and exact tag/commit/tree. It rejects treating the standalone
pin as the dependency. `OLLAMA_LLAMA_CPP_SOURCE` and
`FETCHCONTENT_SOURCE_DIR_LLAMA_CPP` can change the selected source, so the
configured source remains unknown without an observed build configuration.
This is a reviewed source witness, not a CMake interpreter or product-wide
dependency resolver. No code is built or executed, and no runtime or patch
selection claim is made. The historical corpus is unchanged.

```sh
node scripts/golden-regression/fetch-ollama.mjs /tmp/infra-lens-ollama-inputs
node scripts/golden-regression/check-ollama.mjs /tmp/infra-lens-ollama-inputs
```
