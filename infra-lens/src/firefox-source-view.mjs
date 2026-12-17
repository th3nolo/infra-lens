const caveat = "Reviewed source-level call; configured build activation and execution were not evaluated.";
const site = ({ file, line }) => `${file}:${line}`;

export function firefoxSourceView(witness) {
  if (witness?.status !== "source-witness") return null;
  const { symbol, revision, sites, guard } = witness;
  const caller = { id: "firefox-webrtc-caller", label: "WebrtcCallWrapper.cpp", role: "Mozilla caller",
    badge: "Firefox-owned", status: "ok", files: [sites.call.file], tech: "C++",
    notes: `Call at ${site(sites.call)}. Firefox-owned source under ${guard} traversal; activation unknown.` };
  const callee = { id: "firefox-webrtc-definition", label: "libwebrtc call.cc", role: "Vendored definition",
    badge: "Mozilla vendor tree", status: "ok", files: [sites.definition.file, sites.declaration.file], tech: "C++",
    notes: `${symbol} definition at ${site(sites.definition)}. GN-derived build declaration; activation unknown.` };
  return {
    name: "Firefox WebRTC Source", shortName: "Source witness",
    bannerTone: "warning", bannerText: caveat,
    nodes: [caller, callee],
    edges: [{
      from: caller.id, to: callee.id, label: "Source-level call", kind: "firefox-source-call", flows: ["source-call"],
      file: site(sites.call), source: sites.definition.file, target: symbol,
      evidence: { file: sites.call.file, line: sites.call.line, kind: "source-call", excerpt: null },
      buildResolution: "reviewed-firefox-source",
      pinnedBuild: { revision, declarationBlob: sites.call.blob, targetBlob: sites.definition.blob },
      sourceWitness: { symbol, guard, activation: "unknown", declaration: sites.declaration,
        definition: sites.definition, callerBuild: [sites.condition, sites.callerDir, sites.callerSource],
        calleeBuild: [sites.condition, sites.vendorDir, sites.vendorTarget, sites.vendorSource] },
    }],
  };
}

export function firefoxSourceNotes(witness) {
  if (witness?.status !== "source-witness") return [];
  const { sites, symbol, guard } = witness;
  return ["", `### Source witness: \`${symbol}\``, "", caveat,
    `- Firefox caller \`${site(sites.call)}\` → vendored definition \`${site(sites.definition)}\` (declaration \`${site(sites.declaration)}\`).`,
    `- Include evidence: \`${site(sites.include)}\` → \`${site(sites.headerInclude)}\`.`,
    `- Caller build: \`${site(sites.condition)}\` (${guard}) → \`${site(sites.callerDir)}\` → \`${site(sites.callerSource)}\`.`,
    `- Vendor build: \`${site(sites.condition)}\` (${guard}) → \`${site(sites.vendorDir)}\` → \`${site(sites.vendorTarget)}\` → \`${site(sites.vendorSource)}\`.`,
    `- The separate ` + "`MOZ_WEBRTC`" + ` branch at \`${site(sites.headerOnlyGuard)}\` adds a header-search entry at \`${site(sites.headerOnly)}\`; it does not establish build traversal or a call.`,
  ];
}
