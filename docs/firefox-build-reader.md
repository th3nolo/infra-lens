# Read a literal Firefox build declaration offline

The optional evidence reader needs Git and Python 3.9+ (standard library only).
Supply a trusted local checkout with its commit tree and source blobs present.
It does not use the working tree, invoke the build system, fetch objects, or
evaluate repo Python.

```sh
python3 -I infra-lens/bin/firefox-build.py /checkout/firefox \
  --revision 2300983ce3db17171ce897da69650fd11543a51a \
  --file dom/media/webrtc/moz.build \
  --target dom/media/webrtc/third_party_build/webrtc.mozbuild
```

At this revision the reader records the literal include at line 4 and verifies
both Git blobs. The same command with `--file third_party/libwebrtc/moz.build`
and `--target third_party/libwebrtc/api/adaptation/resource_adaptation_api_gn/moz.build`
verifies the generated literal directory declaration at line 10. The checked-in
`README.mozilla.last-vendor` separately reports Mozilla's abbreviated upstream
base `af168e84bf`; this is not the exact patched Firefox tree or a Chromium pin.

Without `--target` the reader inventories up to 1,000 declarations but does
not verify destination blobs. Supported syntax is literal `include()` and
`DIRS += []`; conditional declarations are explicitly context unknown, and
unsupported expressions are counted. Neither a literal at top level nor an
empty query determines whether a particular configured build activates it.
Do not infer an exhaustive graph or a runtime call. This standalone CLI does
not yet change the scanner graph, MCP, impact, or Studio.
