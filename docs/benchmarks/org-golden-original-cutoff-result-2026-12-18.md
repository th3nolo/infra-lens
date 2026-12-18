# December 18 original Golden: retrospective replay

Refs #140. The original input (32 repositories, 16 relationships, seven negative controls) was recovered from the reporter's archive and checked against its published SHA-256. The replay uses **inferred** 06:05 UTC cutoff commits, not archived observations of the original HEADs. The later corrected corpus was not substituted.

The [machine-readable report](org-golden-original-cutoff-result-2026-12-18.json) lists the 32 candidates, coverage and each original verdict. Full worktrees were checked for compatible Git revision and cleanliness. Repositories were scanned in scoped groups or individually, not passed through a single global acceptance join. All declarations and controls keep their original endpoints and scope; narrower results are labeled as such.

| Original positive labels | Result |
| --- | --- |
| 6 package manifest relationships | Exact destination repository joined and cited at the expected source location. This is not dependency lockfile/version equivalence. |
| 3 Node.js requirements | Source declarations observed; not repository joins with established identity. |
| 2 compiler submodule forks | Canonical fork and gitlink evidenced; not the official LLVM checkout. |
| 2 Chromium cases | Source verified, not emitted as corresponding org dependency edges. The original libc++ SHA exists in the split upstream repository named by DEPS. |
| 1 TiDB to CockroachDB case | The cited package belongs to the same organization, not the server repository. |
| 1 FreeBSD to LLVM case | Vendored directory and recorded release; recorded upstream SHA differs from the cutoff LLVM candidate. |
| 1 Ollama to llama.cpp case | Version pin, not a proof of the original vendored-source label. The pin resolves to a different SHA from the cutoff llama.cpp checkout. |

ClickHouse is a second direct example of why date-based candidates are not the original HEADs: the original quote’s fork SHA also exists at [an earlier superproject commit](https://github.com/ClickHouse/ClickHouse/tree/607da8d8c18e52c0d8a99f48102a7c757bce1a1b/contrib/llvm-project). The cutoff candidate points at a different gitlink. Matching one cited file or gitlink alone does not reconstruct the full original tree.

Seven negatives were retained. One held in its narrow manifest route and four had bounded source observations with no matching direct relation in that scope. The other two do not have evidence sufficient for an absence verdict. No global negative-suite pass is claimed.

No original acceptance PASS: branch-tip history is approximate, and a number of labels are broader than what the references and current scanner establish. The separate reconstructed acceptance set is unchanged.
