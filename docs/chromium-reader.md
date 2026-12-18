# Inspect a Chromium checkout pin offline


The optional `bin/chromium-deps.py` helper uses Python 3.8+ and Git, with no
third-party packages. It reads the committed root `DEPS` blob, not the working
tree, and does not run Chromium, gclient, hooks, or build tools:

```sh
python3 -I infra-lens/bin/chromium-deps.py /path/to/chromium-git \
  --revision f7454003bd754b1e082e1e7cf6b299e67c9e6279 --mount src/v8
```

It returns the consuming commit, DEPS blob, evidence lines, dependency URL
and commit, or `status: "unknown"` with the reason. This recognizes literal
HTTPS Git pins and string concatenation with literal `Var` values. Conditional
entries, overrides, unsupported syntax and absent local blobs remain unknown.
The result is a declaration in the specified source revision, not proof
of a materialized checkout, a GN build edge, a symbol call, or runtime traffic.
Local gclient overrides are not inspected. This helper does not change the
scanner, existing CLI, MCP permission boundary, or Studio export.

## Trace from Gin to the pinned V8 source

Use two host-approved local Git object stores (bare repositories are fine).
The reader checks both commits, compares the V8 commit to the root `DEPS`
mount, and reads only regular committed blobs. It does not fetch missing Git
objects, run GN/gclient, or use working-tree files.

```sh
infra-lens chromium-trace /path/to/chromium --revision f7454003bd754b1e082e1e7cf6b299e67c9e6279 \
  --v8 /path/to/v8 --v8-revision 450dd82220f9cbf0b8a414349c57be72f6913604 \
  --out chromium-v8.json
infra-lens path --spec chromium-v8.json --view gn --from gin --to definition
infra-lens path --spec chromium-v8.json --view source-call --from caller --to definition
infra-lens build-ui --spec chromium-v8.json --out chromium-v8.html
```

The **GN declarations** view links Gin's literal `//v8` dependency across the
DEPS pin to the V8 base target, its source set, and `src/api/api.cc`. It cites
both observed V8 target variants; it does not evaluate their build guards.
The **Source witness** view separately cites Gin source membership, the named
`v8::Isolate::Allocate()` call, and its lexical definition in the pinned V8 blob.
The views cannot be implicitly joined to manufacture a runtime or compiler
resolution. Studio includes links to the immutable locations. Existing
read-only MCP `infra_path` and `infra_blast_radius` query the saved snapshot with
no checkout permissions or Python needed. Use caller → definition for a
directed path, or downstream/upstream in impact; a reversed path is not evidence
that no other reverse dependencies exist.

This bounded trace is not a general GN interpreter, C++ resolver, or exhaustive
call graph. It recognizes this specific Gin/V8 route, trusts the host-provided
checkout identities, and does not cover gclient overrides, preprocessor
configuration, target-template expansion, linking, or runtime. A wrong pin,
absent label, unsupported conditional list, or missing blob yields
`status: "unknown"`, exit code 2, and no new snapshot. A prior file at
`--out` is untouched, so check the exit code before using it.

Pinned replays:

| Chromium → V8 | Gin witness | V8 witness |
| --- | --- | --- |
| `f7454003` → `450dd822` | [Call](https://github.com/chromium/chromium/blob/f7454003bd754b1e082e1e7cf6b299e67c9e6279/gin/isolate_holder.cc#L109) | [Definition](https://github.com/v8/v8/blob/450dd82220f9cbf0b8a414349c57be72f6913604/src/api/api.cc#L9803) |
| `76fa3c17` → `5297e56d` | [Call](https://github.com/chromium/chromium/blob/76fa3c1782406c63308c70b54f228fd39c7aaa71/gin/isolate_holder.cc#L115) | [Definition](https://github.com/v8/v8/blob/5297e56d91816747d539abca52b578e5832135f0/src/api/api.cc#L9990) |

## Resolve the V8 pin from an authorized inventory

For a repeatable offline workflow, the host supplies a version-1 JSON inventory
with a `repositories` array. Its rows have `repo` (canonical `owner/name`),
`checkout` (local Git root; relative paths are relative to the inventory file),
and `revision` (full lowercase commit). The inventory can contain other repos
and older or newer V8 snapshots. Treat the inventory as host configuration,
not as data received from the model or from a scanned checkout.

```sh
infra-lens chromium-trace /path/to/chromium --revision 76fa3c1782406c63308c70b54f228fd39c7aaa71 \
  --inventory ./authorized-repos.json --symbol v8::Isolate::Allocate --out chromium-v8.json
infra-lens path --spec chromium-v8.json --view source-call --from caller --to definition
infra-lens mcp --read-only --spec chromium-v8.json
```

The query supplies no V8 path or revision. Infra Lens reads the exact pin in
Chromium's committed `DEPS`, then finds one authorized `v8/v8` row for that pin.
It verifies the commit and approved origin in the local store; it neither falls
back to HEAD nor fetches a missing object. Missing or ambiguous pins and
unsupported symbols return `unknown` without generating a graph. The saved graph
can be queried through either CLI or MCP; MCP does not open the inventory or the
repositories. The explicit two-checkout invocation above still works.
