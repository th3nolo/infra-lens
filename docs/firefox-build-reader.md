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
Do not infer an exhaustive graph or a runtime call. The standalone reader remains available for individual source records.

## Use a pinned build slice in Infra Lens

```sh
node infra-lens/bin/infra-lens.mjs scan /checkout/firefox \
  --mode firefox-build --revision 2300983ce3db17171ce897da69650fd11543a51a \
  --out build.json
node infra-lens/bin/infra-lens.mjs build-ui --spec build.json --out build.html
node infra-lens/bin/infra-lens.mjs export-md --spec build.json
```

The default slice is deliberately bounded, not an ordinary checkout scan.
At the cited revision:

- Firefox media lists the WebRTC build directory (`dom/media/moz.build:56`);
  WebRTC includes its Mozilla-owned defines fragment (`dom/media/webrtc/moz.build:4`).
- The generated vendor root lists an adaptation build directory
  (`third_party/libwebrtc/moz.build:10`); the generated leaf lists the tracked
  `resource.cc` source (`third_party/libwebrtc/api/adaptation/resource_adaptation_api_gn/moz.build:39`).
- Mozilla's media header search refers to the vendored directory at
  `dom/media/moz.build:401` inside the condition at line 396. The declaration
  and guard are recorded in the snapshot, but there is no traversable edge
  from media to that vendor branch. A header search directory is not a call or
  a dependency on the directory's build file even when declared at top level.

For a different slice, pass `--build-file` and `--build-target` together. A
file target can be a literal included build fragment, a directory's
`moz.build`, or a literal `UNIFIED_SOURCES` file. Sources and targets must be
tracked regular Git blobs available locally; no runtime, network fetch,
compiler, or source execution is part of the read. Missing matches, dynamic
expressions and unevaluated conditions do not imply absence or inactivity.

The opt-in stdio MCP tool `infra_scan_repo` accepts
`{repoPath, mode: "firefox-build", revision, buildFile?, buildTarget?}`.
Enable repository access only for trusted local roots. The default read-only
MCP mode can query the exported snapshot through `infra_path` or
`infra_blast_radius` but cannot read a checkout. Studio and export consume the
same saved data. Ordinary repository scans and their permissions are unchanged.
Capacity, runtime, and overall Firefox-build coverage are not assessed.

## Reviewed source witness: Firefox → vendored WebRTC

When eight independently reviewed Git blobs are present byte-for-byte, the
focused default scan adds a separate **Source witness** view. At the pinned
benchmark revision, Firefox-owned `WebrtcCallWrapper.cpp:34` calls
`webrtc::Call::Create`, declared in vendored `call/call.h:74` and defined in
vendored `call/call.cc:445`. The view carries both build trails:
`dom/media/webrtc/moz.build:80` guards both the Mozilla caller branch (:85)
and the vendored library branch (:89). Source selection is recorded in
`libwebrtcglue/moz.build:30` and the generated libwebrtc root (:159) and
`call/call_gn/moz.build:39`. The separate header-search record (:77 under
:47) does not establish compilation or a call.

```sh
node infra-lens/bin/infra-lens.mjs path --spec build.json --view webrtc-source \
  --from firefox-webrtc-caller --to firefox-webrtc-definition
FIREFOX_PINNED_ROOT=/checkout/firefox node --test infra-lens/test/firefox-build.test.mjs
```

This view proves one source-level witness, not a generic C++ analysis,
configured compilation, runtime reachability, overload resolution on new
source, or an exhaustive caller list. Missing or changed blobs leave the
witness unknown and omit the source-call view. Conditional build trails
are evidence only, not unconditional paths in the Build view.
