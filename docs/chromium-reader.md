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
