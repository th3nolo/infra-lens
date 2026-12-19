# Scoped Chromium → V8 witness at the frozen Golden v2 revision

The pinned [Chromium DEPS declaration](https://github.com/chromium/chromium/blob/0e373515f153550e0fecece02c3d7a90e01ad019/DEPS#L3379-L3380) resolves `src/v8` to V8 `106d09d42954a1a8e0d77778f27e98fa713e0238` through [`v8_revision`](https://github.com/chromium/chromium/blob/0e373515f153550e0fecece02c3d7a90e01ad019/DEPS#L344). The capture used local, bounded Git object stores at those commits, not full organization checkouts. V8 is outside the frozen 32-repository roster. This is not a scored Golden result or proof that a build guard or runtime path was active.

| Repository | Commit | Tree | Reviewed blobs |
| --- | --- | --- | --- |
| Chromium | `0e373515f153550e0fecece02c3d7a90e01ad019` | `bd2eeb99a449ff63071d8d259819c7fdf322c73c` | DEPS, `gin/BUILD.gn`, `gin/isolate_holder.cc` |
| V8 | `106d09d42954a1a8e0d77778f27e98fa713e0238` | `b020ba6972ad63a9b05f8a2a1cfb8bcebf6e03ed` | `BUILD.gn`, `src/api/api.cc` |

Use the `chromium-trace` CLI with the Chromium object store and pin, an authorized local inventory containing the pinned V8 store, and `--symbol v8::Isolate::Allocate`. Do not pass a V8 path or revision to the command. Compare `path` output with the read-only MCP `infra_path` call against the saved snapshot.

- The frozen pair yielded four lexical GN hops and one source-call hop, with exact CLI/MCP result equality. V8 [`deps` at line 9037](https://github.com/v8/v8/blob/106d09d42954a1a8e0d77778f27e98fa713e0238/BUILD.gn#L9037) and [line 9119](https://github.com/v8/v8/blob/106d09d42954a1a8e0d77778f27e98fa713e0238/BUILD.gn#L9119) are not `public_deps`. The implementation target is a `v8_cluster_source_set` and names [`api.cc` at line 6479](https://github.com/v8/v8/blob/106d09d42954a1a8e0d77778f27e98fa713e0238/BUILD.gn#L6479).
- The source witness connects [Chromium line 115](https://github.com/chromium/chromium/blob/0e373515f153550e0fecece02c3d7a90e01ad019/gin/isolate_holder.cc#L115) to [V8 line 10349](https://github.com/v8/v8/blob/106d09d42954a1a8e0d77778f27e98fa713e0238/src/api/api.cc#L10349).
- Without the parser change, the exact same stores returned `conditional-or-unsupported-gn-item:v8::v8_base` after resolving the pin. Absent V8 inventory, wrong pin, duplicate exact entries, and absent commit in the selected store still decline.
