# Chromium Golden v2: remaining declarations are not the same kind of link

All three observations use the immutable Chromium `0e373515f153550e0fecece02c3d7a90e01ad019` DEPS blob `e34db7ef194f6cba0f8fd10f27ef098c0bd4e866`. This is bounded declaration evidence, not a change to the frozen Golden score, a full organizational scan, or proof of an active build/runtime dependency.

| Frozen row | Scoped result | What is not proven |
| --- | --- | --- |
| Chromium → ANGLE | [Mount and expression, lines 2096–2097](https://github.com/chromium/chromium/blob/0e373515f153550e0fecece02c3d7a90e01ad019/DEPS#L2096-L2097) use the [ANGLE revision at line 348](https://github.com/chromium/chromium/blob/0e373515f153550e0fecece02c3d7a90e01ad019/DEPS#L348). Exact ANGLE commit `054f074adfa0ec5056b0521d30cf196acc6d1eed` and tree `40729d1ffd4a0ccbf8d3e17f361ba1a5282e2745` were verified in a local, bounded Git object store. | ANGLE is not a member of Golden 32. No build activation or full repository scan. |
| Chromium → LLVM | [Mount lines 1429–1432](https://github.com/chromium/chromium/blob/0e373515f153550e0fecece02c3d7a90e01ad019/DEPS#L1429-L1432) and [line 582](https://github.com/chromium/chromium/blob/0e373515f153550e0fecece02c3d7a90e01ad019/DEPS#L582) pin the [split libcxx Git repository](https://chromium.googlesource.com/external/github.com/llvm/llvm-project/libcxx.git/+/96ad55c7c7b51eba932416c8cd286771a9c33a3e) at `96ad55c7c7b51eba932416c8cd286771a9c33a3e`. The literal mount is `src/third_party/libc++/src`. | This is not an exact revision of the inventory's LLVM monorepo. The split commit records [monorepo origin `5e53cfc`](https://github.com/llvm/llvm-project/commit/5e53cfc48f175e02f785cbe1667e70e6f9a1798e); the origin's `libcxx` subtree and split root both have tree ID `7eef901d59bb6c57992cb980e4ddbec673975138`. The frozen inventory LLVM commit is different. Other LLVM-related declarations are not evaluated by this receipt. |
| Chromium → Node | The [Linux and other platform blocks](https://github.com/chromium/chromium/blob/0e373515f153550e0fecece02c3d7a90e01ad019/DEPS#L864-L921) declare conditional GCS prebuilt objects. Bucket metadata matched name, generation, and size for four objects. | No artifact bytes or declared SHA-256 were verified, no condition was evaluated, and the GCS object name does not establish a `nodejs/node` source commit. The Git pin reader correctly declines. |

The bounded CLI form is `python3 -IB infra-lens/bin/chromium-deps.py <chromium Git root> --revision <full Chromium pin> --mount <exact mount>`. This command reads only the committed DEPS blob; it does not fetch a source repository or an artifact.

For the four Node platform mounts only, pass `--inspect-node-gcs` to get a
`declared-prebuilt-artifact` receipt. It preserves the condition as literal text,
object name and generation, declared size and SHA-256, output name, and
DEPS key lines. The generation is a decimal string so JSON consumers do not
round it. This mode does not query GCS, download bytes, evaluate the condition,
or identify a Node Git commit; the default Git-source mode is unchanged.
