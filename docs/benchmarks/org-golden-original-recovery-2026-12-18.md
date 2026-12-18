# Original organization Golden: recovery audit

Refs #140. The [reporter's archive](https://gist.github.com/semantic-debt/9c386aa66d4948acfdfc6a47b5cac8c2/dea12b587155f54f7be00258b341ba6a5b4a200f) and its three published SHA-256 values were verified against the downloaded files. The original has 32 repositories, 16 positive labels and seven negative definitions. It records branch URLs, not each scanned commit. The file named `golden-corpus-v1` is based on the **corrected** 18/6 set and was pinned at 15:57 UTC. Do not substitute it for the original.

[Source-audit data](org-golden-original-recovery-2026-12-18.json) lists 32 candidate commits on the recorded default branches at or before the 06:05 UTC cutoff, including committer timestamps and the original API `pushed_at` observations. Twenty-four candidates differ from the corrected snapshot. Six have committer timestamps later than recorded `pushed_at`; current history plus commit timestamps cannot prove historical branch tips. No exact HEAD or clock equivalence is claimed.

A selected literal for each of the 16 original labels was found in a source blob at its candidate pin. This is **source observation**, not correctness of the complete claim, a validated dependency join, or a scanner pass. In particular:

- Chromium's `libcxx_revision` appears in `DEPS` at the cutoff candidate. The declaration points at a split libc++ URL; existence of the cited object in the official monorepo is not established by that literal.
- FreeBSD's witness is the declared upstream repository in `VCSVersion.inc`, not a byte-for-byte claim about its entire vendored tree.
- TiDB's witness is a package published under the CockroachDB owner, not evidence of a dependency on the CockroachDB server repository.
- The seven negatives remain unscored. The original includes universal claims over the roster and source-vendoring checks, which are not equivalent to the checker's scoped manifest absence. A forthcoming replay must retain every original label and report unsupported or unresolved cases rather than lowering the denominator.

The separate reconstructed 32-repository benchmark and its receipt are unchanged. This audit is not a substitute and does not complete the historical replay.
