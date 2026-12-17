# B5 · One-hop role validation for Infra Lens #31

This directory is a Linux cloud research harness. It has no import path into the product. The MCP implementation is pinned to [cf0af04](https://github.com/th3nolo/infra-lens/tree/cf0af04e4c03ab1c78a40567e33c7c198a93a566). The reference implementation and run are separate from the default branch. No service, workflow, package entry point, production config or tool definition needs to change.

[Preregistered protocol](PREREGISTRATION.md) · [Registration commit](https://github.com/th3nolo/infra-lens/commit/939b71c44d14827ffdbecd34b7474d606b3bfde9) · [Participant freeze](https://github.com/th3nolo/infra-lens/commit/00ff896ff2ea2b561bc6cf42f8b02a4c53e10951) · [Harness freeze](https://github.com/th3nolo/infra-lens/commit/4fdb3803fca54eb1c6d625ad8392d8e6724d6b65) · [Design fingerprint](design.json) · [Results](RESULTS.md)

## Run modes

The [research config](config.json) contains one boolean, `one_hop_role_check`, defaulting to false. Omission and explicit false keep the original guarded plan and unmodified interpreter. Strings such as `"false"` are rejected. The experimental path is enabled only by constructing `Config(True)` inside the comparison. There is no production switch.

| Arm | Plan selection | Interpretation |
|---|---|---|
| B · default | Guarded B2 plan | Unmodified B3 |
| S · research reference | Frozen B4 | Unmodified B3 |
| R · challenger | Identical to S | B3 evidence checks with a new one-hop role requirement |

[role_policy.py](scripts/role_policy.py) anchors the literal service in the question. The interpreter checks active and passive constructions, directional terms and subject placement. It requires a unique direction and direct scope to return a neighborhood. Ambiguity or a missing witness yields an empty unavailable answer. A recognized scope is projected using the original direction, hop, predecessor, source citation and inference validation. A schema error remains a technical failure. This is a conservative bilingual rule set, with finite vocabulary and grammar coverage.

The comparison uses one proposal per question and no more than one request per distinct plan. Equal plans share replies and drafts. R and S share them on every question. Neither the interpreter nor the selector sees grading metadata. [execute.py](scripts/execute.py) defines the common live and replay policy entry points. [judge4.py](scripts/judge4.py) is the unchanged B4 truth rubric. [metrics.py](scripts/metrics.py) records additional outcomes without replacing the historical definition of an unsupported claim.

## Evidence and verification

The verified cloud archive includes the synthetic input fixtures, authoring record, sealed arm map and grades, raw requests and responses, checksums, B4 replay archive and derived tables. No model weights, server binaries or credentials are distributed. The archive is self-contained for analysis given Python 3.12 with mcp 1.29.0 and jsonschema 4.26.0. In an extracted copy run the following.

```bash
sha256sum --check --quiet SHA256SUMS
python3 -IB verify.py
```

The verifier validates all locks and hashes, rebuilds the bilingual bank, projects and oracles, checks the common request inputs, derives independent evidence sets and grades, enumerates sign assignments, resamples paired projects and regenerates the tables. It performs no inference or tool dispatch. The old B4 set is used only for development regression. The comparison uses compact, deterministic UTF-8 JSON bytes in frozen row order. Each output includes the plan, response, error and answer. Timestamps are outside that record.

The branch contains the code, review ledger, hashes and published analysis. Quick tests do not need a live experiment or model.

```bash
python3 -B scripts/test_roles.py
python3 -B scripts/test_metrics.py
python3 -B scripts/test_interpret.py
python3 -B scripts/test_select.py
```

## Reproduction notes

The actual release run is immutable. Reproducing the analysis uses the records above. A new blind experiment would require a new registration and unused questions. The live run used the model and executable versions in [runtime.json](provenance/runtime.json), with model sources in the client and writer metadata. The original code blobs are identified in [source.json](provenance/source.json). [inherited.json](provenance/inherited.json) pins unchanged B4 files. The only change to the shared file helper is its registration SHA-256.

The writer receives an abstract relationship and neutral markers in one language at a time. It never sees the question in the other language. The two versions are matched on the same semantic task, graph, entity slots, scope and truth. Slot numbers in [eligibility.tsv](eligibility.tsv) are one-based within each intent and language. [bank.py](scripts/bank.py) documents reason codes and deterministically replays selection. Invalid slots and duplicates are excluded automatically. A reviewer familiar with the intervention adjudicated the remaining drafts, with mechanical screening for procedural requests. The archive contains all candidates and decisions, including unused candidates after the quota. The evaluator never supplies replacement wording.

The experimental sequence was participant freeze, independent drafting and eligibility review, input sealing, shared retrieval, draft generation, anonymous scoring, verification, then disclosure. The original B4 replay uses saved requests to avoid changing a historical baseline. All conclusions are limited to these synthetic graph families and this model.
